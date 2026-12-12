import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { feedRun } from "./feed.ts";
import { loadRun, saveRun } from "./runstate.ts";
import { type ExecCall, type Fake, fakeCtx, runRecord, writeFixtures } from "./testkit.ts";

let fake: Fake;
afterEach(() => fake.cleanup());

interface GhState {
  /** Issues already on GitHub, as `gh issue list` shows them. */
  existing?: Array<{ number: number; title: string; body: string; createdAt: string }>;
  /** The first `issue edit` fails, as a flaky network would. */
  failFirstEdit?: boolean;
}

/** gh that numbers new issues after the existing ones and accepts everything else. */
function ghStub(state: GhState = {}) {
  let next = (state.existing ?? []).reduce((max, i) => Math.max(max, i.number), 0) + 1;
  let failEdit = state.failFirstEdit === true;
  return (call: ExecCall) => {
    if (call.cmd !== "gh") return undefined;
    if (call.args[0] === "issue" && call.args[1] === "create") {
      return { stdout: `https://github.com/me/arena-mini/issues/${next++}\n` };
    }
    if (call.args[0] === "issue" && call.args[1] === "list") return { stdout: JSON.stringify(state.existing ?? []) };
    if (call.args[0] === "issue" && call.args[1] === "edit" && failEdit) {
      failEdit = false;
      return { code: 1, stderr: "HTTP 502" };
    }
    return {};
  };
}

function start(contestant: "labeler" | "cmd", state: GhState = {}) {
  fake = fakeCtx({ respond: ghStub(state) });
  writeFixtures(fake.root);
  saveRun(fake.ctx, runRecord({ id: "run-1", contestant }));
}

const gh = (calls: ExecCall[], ...prefix: string[]) =>
  calls.filter((c) => c.cmd === "gh" && prefix.every((p, i) => c.args[i] === p));

describe("feed with a label trigger", () => {
  test("files each issue, then labels it in a separate call", async () => {
    start("labeler");
    const filed = await feedRun(fake.ctx, "run-1", { intervalSeconds: 0, only: null });
    expect(filed).toBe(2);
    const gh2 = fake.calls.filter((c) => c.cmd === "gh").map((c) => c.args.slice(0, 2).join(" "));
    expect(gh2).toEqual(["issue list", "issue create", "issue edit", "issue create", "issue edit"]);
    const edit = gh(fake.calls, "issue", "edit")[0] as ExecCall;
    expect(edit.args).toEqual(["issue", "edit", "1", "--repo", "me/arena-mini", "--add-label", "go"]);
    const run = loadRun(fake.ctx, "run-1");
    expect(run.tasks.a).toMatchObject({ issue: 1 });
    expect(run.tasks.b).toMatchObject({ issue: 2 });
    expect(run.tasks.a?.fed_at).not.toBeNull();
  });

  test("the issue body is the pack's issue text, verbatim", async () => {
    start("labeler");
    await feedRun(fake.ctx, "run-1", { intervalSeconds: 0, only: null });
    const create = gh(fake.calls, "issue", "create")[0] as ExecCall;
    expect(create.args).toContain("First task");
    const bodyFile = create.args[create.args.indexOf("--body-file") + 1] as string;
    expect(readFileSync(bodyFile, "utf8")).toBe("Body of a.\n");
  });

  test("running again resumes: no second issue for a task that has one", async () => {
    start("labeler");
    await feedRun(fake.ctx, "run-1", { intervalSeconds: 0, only: ["a"] });
    expect(gh(fake.calls, "issue", "create")).toHaveLength(1);
    const filed = await feedRun(fake.ctx, "run-1", { intervalSeconds: 0, only: null });
    expect(filed).toBe(1);
    expect(gh(fake.calls, "issue", "create")).toHaveLength(2);
    expect(await feedRun(fake.ctx, "run-1", { intervalSeconds: 0, only: null })).toBe(0);
    expect(gh(fake.calls, "issue", "create")).toHaveLength(2);
    expect(loadRun(fake.ctx, "run-1").tasks.a?.issue).toBe(1);
  });

  test("a label call that fails is retried on re-run without filing the issue twice", async () => {
    start("labeler", { failFirstEdit: true });
    await expect(feedRun(fake.ctx, "run-1", { intervalSeconds: 0, only: null })).rejects.toThrow("HTTP 502");
    const after = loadRun(fake.ctx, "run-1").tasks.a;
    expect(after).toMatchObject({ issue: 1, triggered_at: null });

    const filed = await feedRun(fake.ctx, "run-1", { intervalSeconds: 0, only: null });
    expect(filed).toBe(1);
    const created = gh(fake.calls, "issue", "create").map((c) => c.args[c.args.indexOf("--title") + 1]);
    expect(created).toEqual(["First task", "Second task"]);
    const edits = gh(fake.calls, "issue", "edit").map((c) => c.args[2]);
    expect(edits).toEqual(["1", "1", "2"]);
    const run = loadRun(fake.ctx, "run-1");
    expect(run.tasks.a?.triggered_at).not.toBeNull();
    expect(run.tasks.b?.triggered_at).not.toBeNull();
  });

  test("an issue that was filed but never recorded is adopted, not filed again", async () => {
    const body = "Body of a.";
    start("labeler", { existing: [{ number: 7, title: "First task", body: `${body}\n`, createdAt: "2026-01-01T00:00:05Z" }] });
    const filed = await feedRun(fake.ctx, "run-1", { intervalSeconds: 0, only: null });
    expect(filed).toBe(2);
    const created = gh(fake.calls, "issue", "create").map((c) => c.args[c.args.indexOf("--title") + 1]);
    expect(created).toEqual(["Second task"]);
    const run = loadRun(fake.ctx, "run-1");
    expect(run.tasks.a).toMatchObject({ issue: 7, fed_at: "2026-01-01T00:00:05Z" });
    expect(run.tasks.b?.issue).toBe(8);
    expect(gh(fake.calls, "issue", "edit").map((c) => c.args[2])).toEqual(["7", "8"]);
  });

  test("an issue with the same title but a different body is not adopted", async () => {
    start("labeler", { existing: [{ number: 7, title: "First task", body: "something else", createdAt: "2026-01-01T00:00:05Z" }] });
    await feedRun(fake.ctx, "run-1", { intervalSeconds: 0, only: ["a"] });
    expect(gh(fake.calls, "issue", "create")).toHaveLength(1);
  });

  test("waits at least two seconds between issues, however small the interval", async () => {
    start("labeler");
    const before = fake.clock.ms;
    await feedRun(fake.ctx, "run-1", { intervalSeconds: 0, only: null });
    expect(fake.clock.ms - before).toBe(2000);
    const mid = fake.clock.ms;
    saveRun(fake.ctx, runRecord({ id: "run-2" }));
    await feedRun(fake.ctx, "run-2", { intervalSeconds: 600, only: null });
    expect(fake.clock.ms - mid).toBe(600_000);
  });

  test("an unknown task id is a usage error", async () => {
    start("labeler");
    expect(feedRun(fake.ctx, "run-1", { intervalSeconds: 0, only: ["zzz"] })).rejects.toThrow("not a task");
  });
});

describe("feed with a command trigger", () => {
  test("clones the arena and runs the templated command in the clone", async () => {
    start("cmd");
    await feedRun(fake.ctx, "run-1", { intervalSeconds: 0, only: ["b"] });
    expect(gh(fake.calls, "repo", "clone")).toHaveLength(1);
    expect(gh(fake.calls, "issue", "edit")).toHaveLength(0);
    expect(fake.spawned).toHaveLength(1);
    const spawned = fake.spawned[0];
    const cloneDir = `${fake.ctx.workRoot}/run-1/clones/b`;
    expect(spawned?.cmd).toBe("tool");
    expect(spawned?.args).toEqual(["b", "1", "me/arena-mini", cloneDir]);
    expect(spawned?.opts.cwd).toBe(cloneDir);
    expect(spawned?.opts.logFile).toBe(`${fake.ctx.workRoot}/run-1/logs/b.log`);
    const command = loadRun(fake.ctx, "run-1").tasks.b?.command;
    expect(command).toMatchObject({ exit: 0, timed_out: false });
    expect(command?.ended_at).not.toBeNull();
    expect(loadRun(fake.ctx, "run-1").tasks.b?.triggered_at).toBe(command?.started_at);
  });
});
