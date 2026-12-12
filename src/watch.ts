import { type Command, type Ctx, Fail, UsageError, intFlag, parseCommandArgs, runJson } from "./ctx.ts";
import {
  type CiState,
  type PrRecord,
  type PrState,
  type RunRecord,
  type TaskRecord,
  iso,
  loadRun,
  saveRun,
} from "./runstate.ts";

const USAGE = "usage: watch <run-id> [--timeout <minutes>] [--quiet <minutes>] [--poll <seconds>]";
const MINUTE = 60_000;
/** How long a fresh PR with no checks is given to start them before "no checks" counts as final. */
const CHECKS_GRACE_MS = 2 * MINUTE;

export interface GhCheck {
  __typename?: string;
  status?: string;
  conclusion?: string;
  state?: string;
}

export interface GhPr {
  number: number;
  title: string;
  body: string;
  headRefName: string;
  headRefOid: string;
  isCrossRepository: boolean;
  isDraft: boolean;
  state: "OPEN" | "MERGED" | "CLOSED";
  createdAt: string;
  mergedAt: string | null;
  updatedAt: string;
  author: { login: string } | null;
  closingIssuesReferences?: Array<{ number: number }>;
}

/**
 * The heavy fields, fetched per chosen PR: listing them for every PR in one query exceeds
 * GitHub's GraphQL node limit above ~48 PRs.
 */
export interface GhPrDetails {
  statusCheckRollup?: GhCheck[];
  reviews?: unknown[];
  commits?: unknown[];
}

export interface GhIssue {
  number: number;
  state: "OPEN" | "CLOSED";
  stateReason: string | null;
  closedAt: string | null;
}

/**
 * Whether `pr` belongs to issue `n`. The only place a PR is attributed to a task. Fork PRs never
 * count: anyone can open one against a public arena, but only same-repo branches need write access.
 */
export function linkPrToIssue(
  pr: Pick<GhPr, "isCrossRepository" | "closingIssuesReferences" | "title" | "body" | "headRefName">,
  n: number,
): boolean {
  if (pr.isCrossRepository) return false;
  if ((pr.closingIssuesReferences ?? []).some((ref) => ref.number === n)) return true;
  const mention = new RegExp(`(^|[^\\w/])#${n}\\b`);
  if (mention.test(pr.title) || mention.test(pr.body ?? "")) return true;
  return new RegExp(`issue[-_/]?${n}(?!\\d)`, "i").test(pr.headRefName);
}

const FAILED = ["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE", "ERROR"];
const PENDING = ["PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS", "WAITING", "REQUESTED"];

/** Collapse a PR's check runs and commit statuses into one state. */
export function ciState(rollup: GhCheck[] | undefined): CiState {
  if (!rollup || rollup.length === 0) return "none";
  let pending = false;
  for (const check of rollup) {
    const status = (check.status ?? "").toUpperCase();
    const conclusion = (check.conclusion ?? "").toUpperCase();
    const state = (check.state ?? "").toUpperCase();
    if (FAILED.includes(conclusion) || FAILED.includes(state)) return "failure";
    if (PENDING.includes(state) || (check.__typename === "CheckRun" && status !== "COMPLETED")) pending = true;
  }
  return pending ? "pending" : "success";
}

const STATE_RANK: Record<PrState, number> = { merged: 0, open: 1, closed: 2 };

function prState(pr: GhPr): PrState {
  return pr.state === "MERGED" ? "merged" : pr.state === "OPEN" ? "open" : "closed";
}

/** The PR that stands for a task: merged first, then open, then closed; the newest wins a tie. */
export function choosePr(candidates: GhPr[]): GhPr | undefined {
  return [...candidates].sort((a, b) => {
    const byState = STATE_RANK[prState(a)] - STATE_RANK[prState(b)];
    return byState !== 0 ? byState : b.number - a.number;
  })[0];
}

/** Fold a fresh PR listing entry into the stored record, keeping the observed-change timestamps. */
export function updatePrRecord(previous: PrRecord | null, pr: GhPr, details: GhPrDetails, nowMs: number): PrRecord {
  const ci = ciState(details.statusCheckRollup);
  const sameHead = previous !== null && previous.head_sha === pr.headRefOid;
  const unchanged = sameHead && previous.ci === ci;
  const now = iso(nowMs);
  return {
    number: pr.number,
    head_sha: pr.headRefOid,
    state: prState(pr),
    draft: pr.isDraft,
    author: pr.author?.login ?? "",
    opened_at: pr.createdAt,
    merged_at: pr.mergedAt,
    last_push_at: sameHead ? previous.last_push_at : now,
    last_change_at: unchanged ? previous.last_change_at : now,
    ci,
    reviews: details.reviews?.length ?? 0,
    commits: details.commits?.length ?? 0,
  };
}

/**
 * A task is settled when its PR is merged or closed, or when nothing more is expected of it: the
 * head and checks have been still for `quietMs` with no check pending, or its trigger command has
 * exited and a poll that began after that has run.
 */
export function isSettled(task: TaskRecord, nowMs: number, pollStartedMs: number, quietMs: number): boolean {
  const pr = task.pr;
  if (pr && pr.state !== "open") return true;
  const commandDone =
    task.command?.ended_at != null && pollStartedMs > Date.parse(task.command.ended_at);
  if (!pr) return commandDone;
  if (pr.ci === "pending") return false;
  if (pr.ci === "none" && nowMs - Date.parse(pr.opened_at) < CHECKS_GRACE_MS) return false;
  return commandDone || nowMs - Date.parse(pr.last_change_at) >= quietMs;
}

export interface WatchOptions {
  timeoutMinutes: number;
  quietMinutes: number;
  pollSeconds: number;
}

export interface WatchResult {
  settled: number;
  total: number;
}

async function pollOnce(ctx: Ctx, record: RunRecord, pollStartedMs: number, quietMs: number): Promise<number> {
  const prs = await runJson<GhPr[]>(ctx, "gh", [
    "pr",
    "list",
    "--repo",
    record.repo,
    "--state",
    "all",
    "--limit",
    "200",
    "--json",
    "number,title,body,headRefName,headRefOid,isCrossRepository,isDraft,state,createdAt,mergedAt,updatedAt,author,closingIssuesReferences",
  ]);
  const issues = await runJson<GhIssue[]>(ctx, "gh", [
    "issue",
    "list",
    "--repo",
    record.repo,
    "--state",
    "all",
    "--limit",
    "200",
    "--json",
    "number,state,stateReason,closedAt",
  ]);
  const nowMs = ctx.now();
  let settled = 0;
  for (const task of Object.values(record.tasks)) {
    if (task.issue === null) continue;
    const chosen = choosePr(prs.filter((pr) => linkPrToIssue(pr, task.issue as number)));
    if (chosen) {
      const details = await runJson<GhPrDetails>(ctx, "gh", [
        "pr",
        "view",
        String(chosen.number),
        "--repo",
        record.repo,
        "--json",
        "statusCheckRollup,reviews,commits",
      ]);
      task.pr = updatePrRecord(task.pr, chosen, details, nowMs);
    } else {
      task.pr = null;
    }
    const issue = issues.find((i) => i.number === task.issue);
    task.issue_state = issue
      ? { state: issue.state === "OPEN" ? "open" : "closed", reason: issue.stateReason || null }
      : task.issue_state;
    if (isSettled(task, nowMs, pollStartedMs, quietMs)) settled += 1;
  }
  saveRun(ctx, record);
  return settled;
}

/** Poll the arena until every fed task is settled or the timeout (counted from the last feed) passes. */
export async function watchRun(ctx: Ctx, runId: string, opts: WatchOptions): Promise<WatchResult> {
  const record = loadRun(ctx, runId);
  const started = ctx.now();
  const quietMs = opts.quietMinutes * MINUTE;
  for (;;) {
    const pollStartedMs = ctx.now();
    let settled = 0;
    try {
      settled = await pollOnce(ctx, record, pollStartedMs, quietMs);
    } catch (err) {
      if (!(err instanceof Fail)) throw err;
      ctx.progress(`watch: poll failed, will retry: ${err.message}`);
    }
    const fed = Object.values(record.tasks).filter((t) => t.issue !== null);
    ctx.progress(`watch: ${settled}/${fed.length} settled`);
    if (settled === fed.length) return { settled, total: fed.length };
    const lastFed = Math.max(started, ...fed.map((t) => Date.parse(t.fed_at ?? "")).filter((ms) => !Number.isNaN(ms)));
    if (ctx.now() - lastFed >= opts.timeoutMinutes * MINUTE) return { settled, total: fed.length };
    await ctx.sleep(opts.pollSeconds * 1000);
  }
}

export const watchCommand: Command = async (args, ctx) => {
  const { positionals, values } = parseCommandArgs(
    args,
    USAGE,
    { timeout: { type: "string" }, quiet: { type: "string" }, poll: { type: "string" } },
    { min: 1, max: 1 },
  );
  const poll = intFlag(values.poll, 60, USAGE);
  if (poll < 1) throw new UsageError(USAGE);
  const result = await watchRun(ctx, positionals[0] as string, {
    timeoutMinutes: intFlag(values.timeout, 180, USAGE),
    quietMinutes: intFlag(values.quiet, 20, USAGE),
    pollSeconds: poll,
  });
  return {
    code: 0,
    lines: [`WATCH: ${result.settled}/${result.total} settled`],
    json: result,
  };
};
