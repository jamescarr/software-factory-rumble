import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Contestant, buildVars, loadContestant } from "./contestant.ts";
import { type Command, type Ctx, Fail, UsageError, intFlag, parseCommandArgs, run, runJson } from "./ctx.ts";
import { loadPack } from "./pack.ts";
import { type RunRecord, type TaskRecord, iso, loadRun, saveRun, workDir } from "./runstate.ts";
import { render } from "./template.ts";

const USAGE = "usage: feed <run-id> [--interval <seconds>] [--tasks a,b]";
const MIN_GAP_SECONDS = 2;

/** At most `max` holders at once; waiters are served in order. */
class Limiter {
  private active = 0;
  private readonly waiters: Array<() => void> = [];
  private readonly max: number;

  constructor(max: number) {
    this.max = max;
  }

  async acquire(): Promise<void> {
    if (this.active < this.max) {
      this.active += 1;
      return;
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    this.waiters.push(resolve);
    await promise;
  }

  release(): void {
    const next = this.waiters.shift();
    if (next) next();
    else this.active -= 1;
  }
}

export interface FeedOptions {
  /** Seconds between issue creations; anything under 2 is raised to 2. */
  intervalSeconds: number;
  /** Restrict to these task ids (pack order is kept). */
  only: string[] | null;
}

function issueNumberFrom(output: string): number {
  const match = /\/issues\/(\d+)/.exec(output);
  if (!match) throw new Fail(1, `gh issue create: no issue URL in output: ${output.trim()}`);
  return Number(match[1]);
}

/** Clone the arena and run the contestant's command there; records the outcome on the task. */
async function runCommand(
  ctx: Ctx,
  record: RunRecord,
  contestant: Contestant,
  taskId: string,
  issue: number,
): Promise<void> {
  const task = record.tasks[taskId] as TaskRecord;
  const work = workDir(ctx, record.id);
  const cloneDir = join(work, "clones", taskId);
  const logFile = join(work, "logs", `${taskId}.log`);
  mkdirSync(join(work, "logs"), { recursive: true });
  rmSync(cloneDir, { recursive: true, force: true });
  mkdirSync(join(work, "clones"), { recursive: true });

  task.command = { exit: null, started_at: iso(ctx.now()), ended_at: null, timed_out: false };
  task.triggered_at = task.command.started_at;
  saveRun(ctx, record);

  const finish = (exit: number, timedOut: boolean): void => {
    task.command = { ...(task.command as NonNullable<TaskRecord["command"]>), exit, ended_at: iso(ctx.now()), timed_out: timedOut };
    saveRun(ctx, record);
  };

  const clone = await ctx.exec("gh", ["repo", "clone", record.repo, cloneDir]);
  if (clone.code !== 0) {
    writeFileSync(logFile, `clone failed: ${clone.stderr}`, { flag: "a" });
    finish(clone.code, false);
    return;
  }

  const texts = contestant.trigger.argv;
  const vars = await buildVars(ctx, { runId: record.id, repo: record.repo, packName: record.pack, task: { id: taskId, issueNumber: issue, cloneDir } }, texts);
  const argv = texts.map((arg) => render(arg, vars));
  const [cmd, ...args] = argv as [string, ...string[]];
  const proc = ctx.spawn(cmd, args, { cwd: cloneDir, logFile });
  const { promise: deadline, resolve: expire } = Promise.withResolvers<"timeout">();
  const timer = setTimeout(() => expire("timeout"), contestant.trigger.timeout_minutes * 60_000);
  const outcome = await Promise.race([proc.exited.then((code) => ({ code })), deadline]);
  clearTimeout(timer);
  if (outcome === "timeout") {
    proc.kill();
    finish(await proc.exited, true);
  } else {
    finish(outcome.code, false);
  }
}

interface ListedIssue {
  number: number;
  title: string;
  body: string;
  createdAt: string;
}

/**
 * File the pack's issues in the arena and trigger the contestant on each. Returns how many issues
 * this call filed. A re-run resumes: a task that has an issue and was triggered is skipped; one
 * whose trigger never went out (the label call failed, the process died) is re-triggered without a
 * second issue; one whose `gh issue create` succeeded but was never recorded is adopted by title
 * and body instead of filed again. Re-adding a label the issue already has is a no-op on GitHub.
 */
export async function feedRun(ctx: Ctx, runId: string, opts: FeedOptions): Promise<number> {
  const record = loadRun(ctx, runId);
  const pack = loadPack(ctx, record.pack);
  const contestant = loadContestant(ctx, record.contestant);
  for (const id of opts.only ?? []) {
    if (!pack.tasks[id]) throw new UsageError(`${id}: not a task of pack ${pack.name}\n${USAGE}`);
  }
  const selected = pack.taskIds.filter((id) => opts.only === null || opts.only.includes(id));
  const pending = selected.filter((id) => {
    const task = record.tasks[id] as TaskRecord;
    return task.issue === null || task.triggered_at === null;
  });
  const work = workDir(ctx, runId);
  mkdirSync(join(work, "issues"), { recursive: true });

  const limiter = new Limiter(contestant.trigger.concurrency);
  const running: Promise<void>[] = [];
  const gap = Math.max(opts.intervalSeconds, MIN_GAP_SECONDS) * 1000;

  const unfiled = pending.filter((id) => (record.tasks[id] as TaskRecord).issue === null);
  const listed =
    unfiled.length === 0
      ? []
      : await runJson<ListedIssue[]>(ctx, "gh", [
          "issue",
          "list",
          "--repo",
          record.repo,
          "--state",
          "all",
          "--limit",
          "200",
          "--json",
          "number,title,body,createdAt",
        ]);
  const adopted = new Set<number>();
  let filed = 0;

  for (const [index, id] of pending.entries()) {
    const packTask = pack.tasks[id];
    const task = record.tasks[id];
    if (!packTask || !task) continue;
    if (task.issue === null) {
      const orphan = listed.find(
        (i) => !adopted.has(i.number) && i.title === packTask.title && i.body.trim() === packTask.body.trim(),
      );
      if (orphan) {
        adopted.add(orphan.number);
        task.issue = orphan.number;
        task.fed_at = orphan.createdAt;
        ctx.progress(`feed: ${id} already filed as ${record.repo}#${orphan.number}`);
      } else {
        const bodyFile = join(work, "issues", `${id}.md`);
        writeFileSync(bodyFile, `${packTask.body}\n`);
        const out = await run(ctx, "gh", ["issue", "create", "--repo", record.repo, "--title", packTask.title, "--body-file", bodyFile]);
        task.issue = issueNumberFrom(out);
        task.fed_at = iso(ctx.now());
        ctx.progress(`feed: ${id} -> ${record.repo}#${task.issue}`);
      }
      filed += 1;
      saveRun(ctx, record);
    } else {
      ctx.progress(`feed: ${id}: ${record.repo}#${task.issue} was never triggered, sending the trigger again`);
    }
    const issue = task.issue;

    if (contestant.trigger.kind === "label") {
      // A separate call so a `labeled` event always fires, applied by the logged-in user rather than a bot.
      await run(ctx, "gh", ["issue", "edit", String(issue), "--repo", record.repo, "--add-label", contestant.trigger.label as string]);
      task.triggered_at = iso(ctx.now());
      saveRun(ctx, record);
    } else {
      running.push(
        (async () => {
          await limiter.acquire();
          try {
            await runCommand(ctx, record, contestant, id, issue);
          } finally {
            limiter.release();
          }
        })(),
      );
    }
    if (index < pending.length - 1) await ctx.sleep(gap);
  }

  await Promise.all(running);
  return filed;
}

export const feedCommand: Command = async (args, ctx) => {
  const { positionals, values } = parseCommandArgs(
    args,
    USAGE,
    { interval: { type: "string" }, tasks: { type: "string" } },
    { min: 1, max: 1 },
  );
  const only = typeof values.tasks === "string" ? values.tasks.split(",").filter((t) => t !== "") : null;
  const filed = await feedRun(ctx, positionals[0] as string, {
    intervalSeconds: intFlag(values.interval, 0, USAGE),
    only,
  });
  return { code: 0, lines: [`FEED: ${filed} issues`], json: { filed } };
};
