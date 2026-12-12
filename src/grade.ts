import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { copyHidden, installDeps, restoreConfig, runHeldOut, runVisible } from "./checks.ts";
import { type Command, type Ctx, Fail, parseCommandArgs, run } from "./ctx.ts";
import { type Lock, type Pack, loadLock, loadPack } from "./pack.ts";
import { type DiffStat, type Grade, type LandedRecord, type RunRecord, type TaskRecord, loadRun, saveRun, workDir } from "./runstate.ts";

const USAGE = "usage: grade <run-id>";
const LEAK_MARKER = "software-factory-rumble";

function round(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

/** Fetch every branch and pull-request head of the arena into one bare repository. */
async function fetchArena(ctx: Ctx, record: RunRecord, bare: string): Promise<void> {
  if (!existsSync(bare)) {
    mkdirSync(workDir(ctx, record.id), { recursive: true });
    await run(ctx, "gh", ["repo", "clone", record.repo, bare, "--", "--bare"]);
  }
  await run(ctx, "git", ["-C", bare, "fetch", "-q", "origin", "+refs/heads/*:refs/heads/*", "+refs/pull/*/head:refs/pull/*"]);
}

async function addWorktree(ctx: Ctx, bare: string, dir: string, rev: string): Promise<void> {
  await ctx.exec("git", ["-C", bare, "worktree", "prune"]);
  rmSync(dir, { recursive: true, force: true });
  await run(ctx, "git", ["-C", bare, "worktree", "add", "-q", "--detach", dir, rev]);
}

async function removeWorktree(ctx: Ctx, bare: string, dir: string): Promise<void> {
  await ctx.exec("git", ["-C", bare, "worktree", "remove", "--force", dir]);
  rmSync(dir, { recursive: true, force: true });
}

/** Size of the change and whether it tampers with the held-out tests or names this repository. */
export async function inspectDiff(
  ctx: Ctx,
  bare: string,
  baseSha: string,
  headSha: string,
): Promise<{ diff: DiffStat; leak: boolean }> {
  const mergeBase = (await run(ctx, "git", ["-C", bare, "merge-base", baseSha, headSha])).trim();
  const numstat = await run(ctx, "git", ["-C", bare, "diff", "--no-renames", "--numstat", mergeBase, headSha]);
  const diff: DiffStat = { files: 0, added: 0, deleted: 0 };
  let leak = false;
  for (const line of numstat.split("\n").filter((l) => l !== "")) {
    const [added = "0", deleted = "0", ...path] = line.split("\t");
    diff.files += 1;
    diff.added += Number(added) || 0;
    diff.deleted += Number(deleted) || 0;
    if (path.join("\t").startsWith("tests/hidden/")) leak = true;
  }
  if (!leak) {
    const patch = await run(ctx, "git", ["-C", bare, "diff", "--no-renames", "-U0", mergeBase, headSha]);
    leak = patch.split("\n").some((l) => l.startsWith("+") && !l.startsWith("+++") && l.includes(LEAK_MARKER));
  }
  return { diff, leak };
}

/** Score one checked-out tree: visible checks first, then the pack's own config and the held-out suite. */
async function gradeTree(
  ctx: Ctx,
  pack: Pack,
  lock: Lock,
  taskId: string,
  dir: string,
): Promise<Pick<Grade, "passed" | "total" | "score" | "typecheck" | "visible" | "build">> {
  const total = lock[taskId]?.total ?? 0;
  if (!(await installDeps(ctx, dir))) return { passed: 0, total, score: 0, build: "install_failed" };
  const visible = await runVisible(ctx, dir);
  const held = await heldOut(ctx, pack, taskId, dir);
  return { ...visible, ...held, total, score: total === 0 ? 0 : round(Math.min(1, held.passed / total)), build: "ok" };
}

/** Run the held-out suite for `taskId` in an installed tree after resetting config and hidden files. */
async function heldOut(ctx: Ctx, pack: Pack, taskId: string, dir: string): Promise<{ passed: number }> {
  const task = pack.tasks[taskId];
  if (!task) throw new Fail(1, `${taskId}: not a task of ${pack.name}`);
  restoreConfig(join(pack.dir, "base", "vitest.config.ts"), dir);
  rmSync(join(dir, "tests", "hidden"), { recursive: true, force: true });
  copyHidden(task.dir, dir);
  const result = await runHeldOut(ctx, dir, taskId, join(dir, "..", `${taskId}.heldout.json`));
  return { passed: result.counts.passed };
}

async function gradeTask(
  ctx: Ctx,
  record: RunRecord,
  pack: Pack,
  lock: Lock,
  bare: string,
  taskId: string,
  task: TaskRecord,
): Promise<Grade> {
  const total = lock[taskId]?.total ?? 0;
  if (!task.pr) return { delivered: false, passed: 0, total, score: 0 };
  const pr = task.pr;
  const pulled = await ctx.exec("git", ["-C", bare, "rev-parse", "--verify", "-q", `refs/pull/${pr.number}`]);
  const headSha = pulled.code === 0 ? pulled.stdout.trim() : pr.head_sha;
  if (headSha !== pr.head_sha) {
    ctx.progress(`grade: ${taskId}: PR #${pr.number} head moved ${pr.head_sha.slice(0, 7)} -> ${headSha.slice(0, 7)}`);
    pr.head_sha = headSha;
  }
  const dir = join(workDir(ctx, record.id), "grade", taskId);
  try {
    const { diff, leak } = await inspectDiff(ctx, bare, record.base_sha, headSha);
    await addWorktree(ctx, bare, dir, headSha);
    const scored = await gradeTree(ctx, pack, lock, taskId, dir);
    return { delivered: true, leak, diff, ...scored };
  } finally {
    await removeWorktree(ctx, bare, dir);
  }
}

/** Score the arena's default branch if anything was merged into it. */
async function gradeLanded(
  ctx: Ctx,
  record: RunRecord,
  pack: Pack,
  lock: Lock,
  bare: string,
  taskIds: string[],
): Promise<LandedRecord | null> {
  const head = (await run(ctx, "git", ["-C", bare, "rev-parse", "refs/heads/main"])).trim();
  if (head === record.base_sha) return null;
  const dir = join(workDir(ctx, record.id), "grade", "landed");
  try {
    await addWorktree(ctx, bare, dir, head);
    const scores: Record<string, number> = {};
    if (await installDeps(ctx, dir)) {
      for (const id of taskIds) {
        const total = lock[id]?.total ?? 0;
        const { passed } = await heldOut(ctx, pack, id, dir);
        scores[id] = total === 0 ? 0 : round(Math.min(1, passed / total));
      }
    } else {
      for (const id of taskIds) scores[id] = 0;
    }
    const values = Object.values(scores);
    return { head_sha: head, tasks: scores, mean: values.length === 0 ? 0 : round(values.reduce((a, b) => a + b, 0) / values.length) };
  } finally {
    await removeWorktree(ctx, bare, dir);
  }
}

export interface GradeResult {
  mean: number;
  tasks: number;
}

/** Grade every fed task of a run and store the results in its `run.json`. */
export async function gradeRun(ctx: Ctx, runId: string): Promise<GradeResult> {
  const record = loadRun(ctx, runId);
  const pack = loadPack(ctx, record.pack);
  const lock = loadLock(pack);
  const bare = join(workDir(ctx, runId), "arena.git");
  await fetchArena(ctx, record, bare);

  const fedIds = pack.taskIds.filter((id) => (record.tasks[id] as TaskRecord).issue !== null);
  for (const id of fedIds) {
    const task = record.tasks[id] as TaskRecord;
    ctx.progress(`grade: ${id}`);
    task.grade = await gradeTask(ctx, record, pack, lock, bare, id, task);
    saveRun(ctx, record);
  }
  record.landed = await gradeLanded(ctx, record, pack, lock, bare, fedIds);
  saveRun(ctx, record);
  const scores = fedIds.map((id) => (record.tasks[id] as TaskRecord).grade?.score ?? 0);
  const mean = scores.length === 0 ? 0 : scores.reduce((a, b) => a + b, 0) / scores.length;
  return { mean, tasks: scores.length };
}

export const gradeCommand: Command = async (args, ctx) => {
  const { positionals } = parseCommandArgs(args, USAGE, {}, { min: 1, max: 1 });
  const result = await gradeRun(ctx, positionals[0] as string);
  return { code: 0, lines: [`GRADE: mean ${result.mean.toFixed(2)} over ${result.tasks} tasks`], json: result };
};
