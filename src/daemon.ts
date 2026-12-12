import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Contestant, buildVars, loadContestant } from "./contestant.ts";
import { type Command, type Ctx, type Spawned, UsageError, parseCommandArgs } from "./ctx.ts";
import { type RunRecord, loadRun, workDir } from "./runstate.ts";
import { render } from "./template.ts";

const USAGE = "usage: daemon <run-id>";

/** Start the contestant's long-running process with output going to `<work_dir>/logs/daemon.log`. */
export async function startDaemon(ctx: Ctx, record: RunRecord, contestant: Contestant): Promise<Spawned> {
  const daemon = contestant.daemon;
  if (!daemon) throw new UsageError(`${contestant.name} has no daemon\n${USAGE}`);
  const work = workDir(ctx, record.id);
  mkdirSync(join(work, "logs"), { recursive: true });
  const texts = [...daemon.argv, ...(daemon.cwd === null ? [] : [daemon.cwd]), ...Object.values(daemon.env)];
  const vars = await buildVars(ctx, { runId: record.id, repo: record.repo, packName: record.pack }, texts);
  const [cmd, ...args] = daemon.argv.map((arg) => render(arg, vars)) as [string, ...string[]];
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(daemon.env)) env[key] = render(value, vars);
  return ctx.spawn(cmd, args, {
    cwd: daemon.cwd === null ? work : render(daemon.cwd, vars),
    env,
    logFile: join(work, "logs", "daemon.log"),
  });
}

export const daemonCommand: Command = async (args, ctx) => {
  const { positionals } = parseCommandArgs(args, USAGE, {}, { min: 1, max: 1 });
  const record = loadRun(ctx, positionals[0] as string);
  const contestant = loadContestant(ctx, record.contestant);
  const proc = await startDaemon(ctx, record, contestant);
  const stop = (): void => proc.kill();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const code = await proc.exited;
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
  return { code, lines: [`DAEMON: exited ${code}`], json: { exit: code } };
};
