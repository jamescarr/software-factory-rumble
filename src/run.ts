import { createArena } from "./arena.ts";
import { loadContestant } from "./contestant.ts";
import { type Command, type Ctx, type Spawned, intFlag, parseCommandArgs } from "./ctx.ts";
import { startDaemon } from "./daemon.ts";
import { feedRun } from "./feed.ts";
import { gradeRun } from "./grade.ts";
import { writeReports } from "./report.ts";
import { watchRun } from "./watch.ts";

const USAGE =
  "usage: run <pack> <contestant> [--interval <seconds>] [--tasks a,b] [--timeout <minutes>] [--quiet <minutes>] [--poll <seconds>] [--owner <login>] [--yes]";

export interface RunOptions {
  pack: string;
  contestant: string;
  owner: string;
  yes: boolean;
  intervalSeconds: number;
  only: string[] | null;
  timeoutMinutes: number;
  quietMinutes: number;
  pollSeconds: number;
}

/** Arena, daemon, feed, watch, grade, report: one contestant against one pack. */
export async function runRound(ctx: Ctx, opts: RunOptions): Promise<{ id: string; mean: number }> {
  const arena = await createArena(ctx, { pack: opts.pack, contestant: opts.contestant, owner: opts.owner, yes: opts.yes });
  ctx.progress(`run: ${arena.id} https://github.com/${arena.repo}`);
  const contestant = loadContestant(ctx, opts.contestant);
  let daemon: Spawned | null = null;
  try {
    if (contestant.daemon) {
      daemon = await startDaemon(ctx, arena, contestant);
      ctx.progress("run: daemon started");
    }
    await feedRun(ctx, arena.id, { intervalSeconds: opts.intervalSeconds, only: opts.only });
    await watchRun(ctx, arena.id, {
      timeoutMinutes: opts.timeoutMinutes,
      quietMinutes: opts.quietMinutes,
      pollSeconds: opts.pollSeconds,
    });
  } finally {
    if (daemon) {
      daemon.kill();
      await daemon.exited;
    }
  }
  const graded = await gradeRun(ctx, arena.id);
  writeReports(ctx);
  return { id: arena.id, mean: graded.mean };
}

export const runCommand: Command = async (args, ctx) => {
  const { positionals, values } = parseCommandArgs(
    args,
    USAGE,
    {
      interval: { type: "string" },
      tasks: { type: "string" },
      timeout: { type: "string" },
      quiet: { type: "string" },
      poll: { type: "string" },
      owner: { type: "string" },
      yes: { type: "boolean" },
    },
    { min: 2, max: 2 },
  );
  const result = await runRound(ctx, {
    pack: positionals[0] as string,
    contestant: positionals[1] as string,
    owner: typeof values.owner === "string" ? values.owner : (ctx.env.RUMBLE_OWNER ?? "jamescarr"),
    yes: values.yes === true,
    intervalSeconds: intFlag(values.interval, 0, USAGE),
    only: typeof values.tasks === "string" ? values.tasks.split(",").filter((t) => t !== "") : null,
    timeoutMinutes: intFlag(values.timeout, 180, USAGE),
    quietMinutes: intFlag(values.quiet, 20, USAGE),
    pollSeconds: Math.max(1, intFlag(values.poll, 60, USAGE)),
  });
  return { code: 0, lines: [`RUN: ${result.id} mean ${result.mean.toFixed(2)}`], json: result };
};
