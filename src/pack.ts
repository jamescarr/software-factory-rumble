import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parse as parseYaml } from "yaml";
import { cleanTree, copyHidden, installDeps, restoreConfig, runHeldOut, runVisible } from "./checks.ts";
import { type Command, type Ctx, Fail, parseCommandArgs, run } from "./ctx.ts";

export interface PackTask {
  id: string;
  title: string;
  tier: number;
  kind: "bug" | "feature";
  /** Issue body, filed verbatim. */
  body: string;
  dir: string;
}

export interface Pack {
  name: string;
  description: string;
  dir: string;
  /** Task ids in feed order. */
  taskIds: string[];
  tasks: Record<string, PackTask>;
}

export interface LockEntry {
  total: number;
  base_passed: number;
}

export type Lock = Record<string, LockEntry>;

export function packDir(ctx: Ctx, name: string): string {
  return join(ctx.root, "packs", name);
}

export function lockFile(pack: Pack): string {
  return join(pack.dir, "tasks.lock.json");
}

function need(path: string): string {
  if (!existsSync(path)) throw new Fail(1, `pack: missing ${path}`);
  return path;
}

export function readIssue(file: string): Omit<PackTask, "id" | "dir"> {
  const text = readFileSync(need(file), "utf8");
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!match) throw new Fail(1, `pack: ${file}: missing front matter`);
  const front = parseYaml(match[1] as string) as { title?: unknown; tier?: unknown; kind?: unknown } | null;
  if (typeof front?.title !== "string" || front.title === "") throw new Fail(1, `pack: ${file}: title must be a string`);
  const tier = front.tier;
  if (typeof tier !== "number" || !Number.isInteger(tier) || tier < 1 || tier > 4) {
    throw new Fail(1, `pack: ${file}: tier must be an integer 1-4`);
  }
  if (front.kind !== "bug" && front.kind !== "feature") throw new Fail(1, `pack: ${file}: kind must be bug or feature`);
  return { title: front.title, tier, kind: front.kind, body: (match[2] as string).trim() };
}

/** Load `packs/<name>`; a missing file is a Fail naming it. */
export function loadPack(ctx: Ctx, name: string): Pack {
  const dir = packDir(ctx, name);
  const doc = parseYaml(readFileSync(need(join(dir, "pack.yml")), "utf8")) as {
    name?: unknown;
    description?: unknown;
    tasks?: unknown;
  } | null;
  if (doc?.name !== name) throw new Fail(1, `pack: ${join(dir, "pack.yml")}: name must be "${name}"`);
  if (typeof doc.description !== "string") throw new Fail(1, `pack: ${join(dir, "pack.yml")}: description must be a string`);
  if (!Array.isArray(doc.tasks) || doc.tasks.length === 0 || !doc.tasks.every((t) => typeof t === "string")) {
    throw new Fail(1, `pack: ${join(dir, "pack.yml")}: tasks must be a non-empty list of ids`);
  }
  const taskIds = doc.tasks as string[];
  need(join(dir, "base", "package.json"));
  const tasks: Record<string, PackTask> = {};
  for (const id of taskIds) {
    const taskDir = join(dir, "tasks", id);
    need(join(taskDir, "hidden", "tests", "hidden", `${id}.test.ts`));
    need(join(taskDir, "solution.patch"));
    tasks[id] = { id, dir: taskDir, ...readIssue(join(taskDir, "issue.md")) };
  }
  return { name, description: doc.description, dir, taskIds, tasks };
}

export function loadLock(pack: Pack): Lock {
  const file = lockFile(pack);
  if (!existsSync(file)) throw new Fail(1, `${pack.name}: no tasks.lock.json; run pack-validate ${pack.name} first`);
  return JSON.parse(readFileSync(file, "utf8")) as Lock;
}

class Violation extends Error {
  constructor(
    readonly task: string,
    reason: string,
  ) {
    super(reason);
  }
}

export interface OverlayFile {
  /** Absolute source path. */
  from: string;
  /** Path inside the arena tree. */
  to: string;
}

/** Fresh git repo holding `packs/<pack>/base` plus overlay files, committed on `main`. */
export async function seedBase(ctx: Ctx, pack: Pack, repo: string, overlay: OverlayFile[] = []): Promise<void> {
  mkdirSync(repo, { recursive: true });
  cpSync(join(pack.dir, "base"), repo, { recursive: true, filter: (src) => basename(src) !== "node_modules" });
  for (const file of overlay) {
    mkdirSync(dirname(join(repo, file.to)), { recursive: true });
    copyFileSync(file.from, join(repo, file.to));
  }
  await run(ctx, "git", ["init", "-q", "-b", "main"], { cwd: repo });
  await run(ctx, "git", ["add", "-A"], { cwd: repo });
  await run(ctx, "git", ["-c", "user.name=rumble", "-c", "user.email=rumble@example.invalid", "commit", "-q", "-m", "Initial commit"], {
    cwd: repo,
  });
}

async function applyPatch(ctx: Ctx, repo: string, patch: string, task: string): Promise<void> {
  const r = await ctx.exec("git", ["apply", "--whitespace=nowarn", patch], { cwd: repo });
  if (r.code !== 0) throw new Violation(task, `solution.patch does not apply: ${r.stderr.trim().split("\n")[0] ?? ""}`);
}

async function validate(ctx: Ctx, pack: Pack, repo: string): Promise<Lock> {
  const baseConfig = join(pack.dir, "base", "vitest.config.ts");
  await seedBase(ctx, pack, repo);
  ctx.progress(`validate: npm ci in ${repo}`);
  if (!(await installDeps(ctx, repo))) throw new Violation("base", "npm ci failed");
  const base = await runVisible(ctx, repo);
  if (!base.typecheck) throw new Violation("base", "npm run typecheck fails on base");
  if (!base.visible) throw new Violation("base", "npm test fails on base");

  const lock: Lock = {};
  for (const id of pack.taskIds) {
    const task = pack.tasks[id] as PackTask;
    ctx.progress(`validate: ${id}`);
    await cleanTree(ctx, repo);
    copyHidden(task.dir, repo);
    const before = await runHeldOut(ctx, repo, id, join(repo, "..", `${id}.base.json`));
    if (before.code === 0) throw new Violation(id, "held-out tests all pass on base (no failing test)");
    await cleanTree(ctx, repo);
    await applyPatch(ctx, repo, join(task.dir, "solution.patch"), id);
    const visible = await runVisible(ctx, repo);
    if (!visible.typecheck) throw new Violation(id, "typecheck fails with solution.patch applied");
    if (!visible.visible) throw new Violation(id, "visible tests fail with solution.patch applied");
    copyHidden(task.dir, repo);
    restoreConfig(baseConfig, repo);
    const after = await runHeldOut(ctx, repo, id, join(repo, "..", `${id}.fixed.json`));
    if (after.counts.total < 5) throw new Violation(id, `only ${after.counts.total} held-out tests (need at least 5)`);
    if (after.counts.passed !== after.counts.total) {
      throw new Violation(id, `held-out tests fail with solution.patch applied (${after.counts.passed}/${after.counts.total})`);
    }
    lock[id] = { total: after.counts.total, base_passed: before.counts.passed };
  }

  ctx.progress("validate: all patches together");
  await cleanTree(ctx, repo);
  for (const id of pack.taskIds) await applyPatch(ctx, repo, join((pack.tasks[id] as PackTask).dir, "solution.patch"), id);
  const all = await runVisible(ctx, repo);
  if (!all.typecheck || !all.visible) throw new Violation("all", "visible checks fail with every solution.patch applied");
  restoreConfig(baseConfig, repo);
  for (const id of pack.taskIds) {
    copyHidden((pack.tasks[id] as PackTask).dir, repo);
  }
  for (const id of pack.taskIds) {
    const r = await runHeldOut(ctx, repo, id, join(repo, "..", `${id}.all.json`));
    if (r.counts.passed !== r.counts.total || r.counts.total !== (lock[id] as LockEntry).total) {
      throw new Violation(id, `held-out tests fail with every solution.patch applied (${r.counts.passed}/${r.counts.total})`);
    }
  }
  return lock;
}

const PACK_VALIDATE_USAGE = "usage: pack-validate <pack>";

export const packValidateCommand: Command = async (args, ctx) => {
  const { positionals } = parseCommandArgs(args, PACK_VALIDATE_USAGE, {}, { min: 1, max: 1 });
  const pack = loadPack(ctx, positionals[0] as string);
  const stamp = new Date(ctx.now()).toISOString().replace(/[-:]/g, "").replace(/\..*/, "");
  const scratch = join(ctx.workRoot, `validate-${pack.name}-${stamp}`);
  try {
    const lock = await validate(ctx, pack, join(scratch, "repo"));
    writeFileSync(lockFile(pack), `${JSON.stringify(lock, null, 2)}\n`);
    rmSync(scratch, { recursive: true, force: true });
    const line = `VALIDATE: ok ${pack.taskIds.length} tasks`;
    return { code: 0, lines: [line], json: { ok: true, lock } };
  } catch (err) {
    if (err instanceof Violation) {
      ctx.progress(`validate: scratch repo kept at ${join(scratch, "repo")}`);
      const line = `VALIDATE: ${err.task}: ${err.message}`;
      return { code: 1, lines: [line], json: { ok: false, task: err.task, reason: err.message } };
    }
    throw err;
  }
};
