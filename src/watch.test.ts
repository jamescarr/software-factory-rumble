import { afterEach, describe, expect, test } from "bun:test";
import { loadRun, saveRun } from "./runstate.ts";
import { type ExecCall, type Fake, fakeCtx, runRecord, task } from "./testkit.ts";
import { type GhPr, choosePr, ciState, isSettled, linkPrToIssue, watchRun } from "./watch.ts";

let fake: Fake;
afterEach(() => fake?.cleanup());

const pr = (over: Partial<GhPr> = {}): GhPr => ({
  number: 3,
  title: "A change",
  body: "",
  headRefName: "feature/x",
  headRefOid: "abc123",
  isCrossRepository: false,
  isDraft: false,
  state: "OPEN",
  createdAt: "2026-01-01T00:00:00Z",
  mergedAt: null,
  updatedAt: "2026-01-01T00:00:00Z",
  author: { login: "me" },
  closingIssuesReferences: [],
  ...over,
});

describe("linkPrToIssue", () => {
  test("a closing reference links", () => {
    expect(linkPrToIssue(pr({ closingIssuesReferences: [{ number: 12 }] }), 12)).toBe(true);
    expect(linkPrToIssue(pr({ closingIssuesReferences: [{ number: 13 }] }), 12)).toBe(false);
  });

  test("a #n mention in the title or body links", () => {
    expect(linkPrToIssue(pr({ title: "Fix #12" }), 12)).toBe(true);
    expect(linkPrToIssue(pr({ body: "Fixes #12." }), 12)).toBe(true);
    expect(linkPrToIssue(pr({ body: "first line\nCloses #12\n" }), 12)).toBe(true);
  });

  test("#12 does not match #123, and a URL fragment does not count", () => {
    expect(linkPrToIssue(pr({ body: "Fixes #123" }), 12)).toBe(false);
    expect(linkPrToIssue(pr({ body: "see other/repo#12" }), 12)).toBe(false);
    expect(linkPrToIssue(pr({ body: "Fixes #12" }), 123)).toBe(false);
  });

  test("a branch named for the issue links, in several spellings, case-insensitively", () => {
    for (const ref of ["issue-12", "oracle/issue-12", "fix/issue_12", "Issue/12", "symphony/ISSUE-12"]) {
      expect(linkPrToIssue(pr({ headRefName: ref }), 12)).toBe(true);
    }
    expect(linkPrToIssue(pr({ headRefName: "issue-123" }), 12)).toBe(false);
    expect(linkPrToIssue(pr({ headRefName: "issue-1" }), 12)).toBe(false);
  });

  test("a fork PR never links, whatever it says", () => {
    const fork = pr({
      isCrossRepository: true,
      title: "Fixes #12",
      body: "Fixes #12",
      headRefName: "issue-12",
      closingIssuesReferences: [{ number: 12 }],
    });
    expect(linkPrToIssue(fork, 12)).toBe(false);
  });

  test("an unrelated PR does not link", () => {
    expect(linkPrToIssue(pr(), 12)).toBe(false);
  });
});

describe("choosePr", () => {
  test("merged beats open beats closed, the highest number breaks ties", () => {
    const merged = pr({ number: 4, state: "MERGED" });
    const open7 = pr({ number: 7 });
    const open9 = pr({ number: 9 });
    const closed = pr({ number: 11, state: "CLOSED" });
    expect(choosePr([closed, open7, merged, open9])?.number).toBe(4);
    expect(choosePr([closed, open7, open9])?.number).toBe(9);
    expect(choosePr([pr({ number: 2, state: "CLOSED" }), closed])?.number).toBe(11);
    expect(choosePr([])).toBeUndefined();
  });
});

describe("ciState", () => {
  test("collapses check runs and statuses", () => {
    expect(ciState(undefined)).toBe("none");
    expect(ciState([])).toBe("none");
    const ok = { __typename: "CheckRun", status: "COMPLETED", conclusion: "SUCCESS" };
    expect(ciState([ok, { __typename: "CheckRun", status: "COMPLETED", conclusion: "SKIPPED" }])).toBe("success");
    expect(ciState([ok, { __typename: "CheckRun", status: "IN_PROGRESS", conclusion: "" }])).toBe("pending");
    expect(ciState([ok, { __typename: "CheckRun", status: "COMPLETED", conclusion: "FAILURE" }])).toBe("failure");
    expect(ciState([{ __typename: "StatusContext", state: "PENDING" }])).toBe("pending");
    expect(ciState([{ __typename: "StatusContext", state: "SUCCESS" }])).toBe("success");
  });
});

const T0 = Date.parse("2026-01-01T01:00:00Z");
const MIN = 60_000;
const openPr = (over: object = {}) => ({
  number: 3,
  head_sha: "abc",
  state: "open" as const,
  draft: false,
  author: "me",
  opened_at: "2026-01-01T00:00:00.000Z",
  merged_at: null,
  last_push_at: "2026-01-01T00:00:00.000Z",
  last_change_at: "2026-01-01T00:00:00.000Z",
  ci: "success" as const,
  reviews: 0,
  commits: 1,
  ...over,
});

describe("isSettled", () => {
  test("merged and closed PRs are settled whatever else is going on", () => {
    expect(isSettled(task({ issue: 1, pr: openPr({ state: "merged", ci: "pending" }) }), T0, T0, 20 * MIN)).toBe(true);
    expect(isSettled(task({ issue: 1, pr: openPr({ state: "closed" }) }), T0, T0, 20 * MIN)).toBe(true);
  });

  test("an open PR settles once head and checks have been still for the quiet period", () => {
    const quiet = task({ issue: 1, pr: openPr({ last_change_at: new Date(T0 - 19 * MIN).toISOString() }) });
    expect(isSettled(quiet, T0, T0, 20 * MIN)).toBe(false);
    expect(isSettled(quiet, T0 + MIN, T0 + MIN, 20 * MIN)).toBe(true);
  });

  test("a pending check blocks settling even after a long quiet", () => {
    const pending = task({ issue: 1, pr: openPr({ ci: "pending", last_change_at: new Date(T0 - 90 * MIN).toISOString() }) });
    expect(isSettled(pending, T0, T0, 20 * MIN)).toBe(false);
  });

  test("a task with no PR and no finished command is never settled", () => {
    expect(isSettled(task({ issue: 1 }), T0 + 999 * MIN, T0 + 999 * MIN, 20 * MIN)).toBe(false);
  });

  test("a finished command settles after one poll that began after it ended", () => {
    const ended = new Date(T0 - MIN).toISOString();
    const command = { exit: 0, started_at: ended, ended_at: ended, timed_out: false };
    expect(isSettled(task({ issue: 1, command }), T0, T0 - 2 * MIN, 20 * MIN)).toBe(false);
    expect(isSettled(task({ issue: 1, command }), T0, T0, 20 * MIN)).toBe(true);
  });

  test("a finished command does not settle a PR whose checks are still running", () => {
    const ended = new Date(T0 - 5 * MIN).toISOString();
    const command = { exit: 0, started_at: ended, ended_at: ended, timed_out: false };
    expect(isSettled(task({ issue: 1, command, pr: openPr({ ci: "pending" }) }), T0, T0, 20 * MIN)).toBe(false);
    expect(isSettled(task({ issue: 1, command, pr: openPr({ ci: "success" }) }), T0, T0, 20 * MIN)).toBe(true);
  });

  test("a brand-new PR without checks is given time to start them", () => {
    const ended = new Date(T0 - MIN).toISOString();
    const command = { exit: 0, started_at: ended, ended_at: ended, timed_out: false };
    const fresh = openPr({ ci: "none", opened_at: new Date(T0 - 30_000).toISOString() });
    expect(isSettled(task({ issue: 1, command, pr: fresh }), T0, T0, 20 * MIN)).toBe(false);
    const older = openPr({ ci: "none", opened_at: new Date(T0 - 3 * MIN).toISOString() });
    expect(isSettled(task({ issue: 1, command, pr: older }), T0, T0, 20 * MIN)).toBe(true);
  });
});

/** gh answers for one arena: `prs` is the list, `details` the per-PR view, `issues` the issue list. */
function arena(state: { prs: object[]; details?: object; issues?: object[] }) {
  return (call: ExecCall) => {
    if (call.cmd !== "gh") return undefined;
    if (call.args[0] === "pr" && call.args[1] === "list") return { stdout: JSON.stringify(state.prs) };
    if (call.args[0] === "pr" && call.args[1] === "view") {
      return { stdout: JSON.stringify(state.details ?? { statusCheckRollup: [], reviews: [], commits: [{}] }) };
    }
    if (call.args[0] === "issue" && call.args[1] === "list") return { stdout: JSON.stringify(state.issues ?? []) };
    return undefined;
  };
}

describe("watchRun", () => {
  test("ends at the timeout, counted from the last feed, when nothing arrives", async () => {
    fake = fakeCtx({ respond: arena({ prs: [] }) });
    const fedAt = new Date(fake.clock.ms).toISOString();
    saveRun(fake.ctx, runRecord({ id: "r", tasks: { a: task({ issue: 1, fed_at: fedAt }) } }));
    const result = await watchRun(fake.ctx, "r", { timeoutMinutes: 10, quietMinutes: 5, pollSeconds: 60 });
    expect(result).toEqual({ settled: 0, total: 1 });
    expect((fake.clock.ms - Date.parse(fedAt)) / MIN).toBe(10);
  });

  test("settles a PR whose checks pass once it has been still for the quiet period", async () => {
    const rollup = [{ __typename: "CheckRun", status: "COMPLETED", conclusion: "SUCCESS" }];
    fake = fakeCtx({
      respond: arena({
        prs: [pr({ number: 5, body: "Fixes #1", createdAt: "2026-01-01T00:00:00Z" })],
        details: { statusCheckRollup: rollup, reviews: [{}], commits: [{}, {}] },
        issues: [{ number: 1, state: "OPEN", stateReason: "", closedAt: null }],
      }),
    });
    saveRun(fake.ctx, runRecord({ id: "r", tasks: { a: task({ issue: 1, fed_at: new Date(fake.clock.ms).toISOString() }) } }));
    const start = fake.clock.ms;
    const result = await watchRun(fake.ctx, "r", { timeoutMinutes: 120, quietMinutes: 5, pollSeconds: 60 });
    expect(result).toEqual({ settled: 1, total: 1 });
    expect((fake.clock.ms - start) / MIN).toBe(5);
    const saved = loadRun(fake.ctx, "r").tasks.a;
    expect(saved?.pr).toMatchObject({ number: 5, head_sha: "abc123", ci: "success", reviews: 1, commits: 2, state: "open" });
    expect(saved?.issue_state).toEqual({ state: "open", reason: null });
  });

  test("a fork PR that claims the issue is ignored", async () => {
    fake = fakeCtx({ respond: arena({ prs: [pr({ number: 5, body: "Fixes #1", isCrossRepository: true })] }) });
    saveRun(fake.ctx, runRecord({ id: "r", tasks: { a: task({ issue: 1, fed_at: new Date(fake.clock.ms).toISOString() }) } }));
    await watchRun(fake.ctx, "r", { timeoutMinutes: 3, quietMinutes: 1, pollSeconds: 60 });
    expect(loadRun(fake.ctx, "r").tasks.a?.pr).toBeNull();
  });

  test("tasks that were never fed do not hold the watch open", async () => {
    fake = fakeCtx({ respond: arena({ prs: [pr({ state: "MERGED", body: "Fixes #1", mergedAt: "2026-01-01T00:10:00Z" })] }) });
    saveRun(fake.ctx, runRecord({ id: "r", tasks: { a: task({ issue: 1, fed_at: new Date(fake.clock.ms).toISOString() }), b: task() } }));
    expect(await watchRun(fake.ctx, "r", { timeoutMinutes: 60, quietMinutes: 20, pollSeconds: 60 })).toEqual({ settled: 1, total: 1 });
  });
});
