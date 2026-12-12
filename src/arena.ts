import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildVars, doctorChecks, doctorVerdict, loadContestant } from "./contestant.ts";
import { type Command, type Ctx, Fail, parseCommandArgs, run } from "./ctx.ts";
import { loadLock, loadPack, seedBase } from "./pack.ts";
import { type RunRecord, type TaskRecord, iso, loadRun, saveRun, workDir } from "./runstate.ts";
import { render } from "./template.ts";

const CREATE_USAGE = "usage: arena-create <pack> <contestant> [--owner <login>] [--yes]";
const ARCHIVE_USAGE = "usage: arena-archive <run-id>";
const DEFAULT_OWNER = "jamescarr";

/** `20261212-143005` in UTC. */
export function stamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
}

/** A dotenv file body for `gh secret set --env-file`; keeps secrets out of argv. */
function dotenv(entries: Array<[string, string]>): string {
  return entries.map(([k, v]) => `${k}="${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join("\n");
}

export interface CreateOptions {
  pack: string;
  contestant: string;
  owner: string;
  yes: boolean;
}

/** Create the public arena repo for one run and write its `run.json`. */
export async function createArena(ctx: Ctx, opts: CreateOptions): Promise<RunRecord> {
  const pack = loadPack(ctx, opts.pack);
  const lock = loadLock(pack);
  for (const id of pack.taskIds) if (!lock[id]) throw new Fail(1, `${pack.name}: tasks.lock.json has no entry for ${id}; run pack-validate`);
  const contestant = loadContestant(ctx, opts.contestant);

  const report = await doctorChecks(ctx, contestant);
  if (report.missing.length > 0) {
    for (const line of report.lines) ctx.progress(line);
    throw new Fail(1, doctorVerdict(report));
  }

  const id = `${pack.name}-${contestant.name}-${stamp(ctx.now())}`;
  const repo = `${opts.owner}/arena-${id}`;
  const work = workDir(ctx, id);
  const seed = join(work, "seed");
  const baseVars = await buildVars(ctx, { runId: id, repo, packName: pack.name }, [
    ...contestant.render.map((f) => readFileSync(join(contestant.dir, f.from), "utf8")),
    contestant.arena.manual ?? "",
    contestant.model ?? "",
  ]);

  ctx.progress(`arena: seeding ${seed}`);
  await seedBase(
    ctx,
    pack,
    seed,
    contestant.arena.overlay.map((f) => ({ from: join(contestant.dir, f.from), to: f.to })),
  );
  const baseSha = (await run(ctx, "git", ["rev-parse", "HEAD"], { cwd: seed })).trim();

  ctx.progress(`arena: creating https://github.com/${repo}`);
  await run(ctx, "gh", [
    "repo",
    "create",
    repo,
    "--public",
    "--source",
    seed,
    "--remote",
    "origin",
    "--push",
    "--description",
    pack.description,
  ]);

  // Lets workflow tokens open pull requests (the Claude and Oz actions need it).
  const perms = await ctx.exec("gh", [
    "api",
    "-X",
    "PUT",
    `repos/${repo}/actions/permissions/workflow`,
    "-f",
    "default_workflow_permissions=write",
    "-F",
    "can_approve_pull_request_reviews=true",
  ]);
  if (perms.code !== 0) ctx.progress(`arena: could not enable workflow pull requests: ${perms.stderr.trim()}`);

  for (const label of contestant.arena.labels) {
    await run(ctx, "gh", ["label", "create", label, "--repo", repo, "--force"]);
  }

  const secrets: Array<[string, string]> = [];
  for (const name of contestant.arena.secrets) {
    const value = ctx.env[name];
    if (value !== undefined && value !== "") secrets.push([name, value]);
  }
  if (secrets.length > 0) {
    const file = join(work, "secrets.env");
    writeFileSync(file, dotenv(secrets), { mode: 0o600 });
    chmodSync(file, 0o600);
    try {
      await run(ctx, "gh", ["secret", "set", "--env-file", file, "--repo", repo]);
    } finally {
      rmSync(file, { force: true });
    }
    ctx.progress(`arena: set secrets ${secrets.map(([n]) => n).join(", ")}`);
  }

  for (const file of contestant.render) {
    const out = join(work, file.to);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, render(readFileSync(join(contestant.dir, file.from), "utf8"), baseVars));
  }

  if (contestant.arena.manual) {
    console.error(render(contestant.arena.manual, baseVars));
    if (!opts.yes) prompt("Press Enter when done: ");
  }

  const tasks: Record<string, TaskRecord> = {};
  for (const taskId of pack.taskIds) {
    const task = pack.tasks[taskId];
    if (!task) continue;
    tasks[taskId] = {
      tier: task.tier,
      kind: task.kind,
      issue: null,
      fed_at: null,
      triggered_at: null,
      command: null,
      pr: null,
      issue_state: null,
      grade: null,
    };
  }
  const record: RunRecord = {
    id,
    pack: pack.name,
    contestant: contestant.name,
    control: contestant.control,
    model: contestant.model === null ? null : render(contestant.model, baseVars),
    repo,
    base_sha: baseSha,
    created_at: iso(ctx.now()),
    cost_usd: null,
    tasks,
    landed: null,
  };
  saveRun(ctx, record);
  return record;
}

export const arenaCreateCommand: Command = async (args, ctx) => {
  const { positionals, values } = parseCommandArgs(
    args,
    CREATE_USAGE,
    { owner: { type: "string" }, yes: { type: "boolean" } },
    { min: 2, max: 2 },
  );
  const owner = typeof values.owner === "string" ? values.owner : (ctx.env.RUMBLE_OWNER ?? DEFAULT_OWNER);
  const record = await createArena(ctx, {
    pack: positionals[0] as string,
    contestant: positionals[1] as string,
    owner,
    yes: values.yes === true,
  });
  return {
    code: 0,
    lines: [`ARENA: ${record.id} https://github.com/${record.repo}`],
    json: { id: record.id, repo: record.repo },
  };
};

export const arenaArchiveCommand: Command = async (args, ctx) => {
  const { positionals } = parseCommandArgs(args, ARCHIVE_USAGE, {}, { min: 1, max: 1 });
  const record = loadRun(ctx, positionals[0] as string);
  await run(ctx, "gh", ["repo", "archive", record.repo, "--yes"]);
  return { code: 0, lines: [`ARCHIVE: ${record.repo}`], json: { repo: record.repo, archived: true } };
};
