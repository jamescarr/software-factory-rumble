import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { feedRun } from "./feed.ts";
import { loadRun, saveRun } from "./runstate.ts";
import { type ExecCall, type Fake, fakeCtx, runRecord, writeFixtures } from "./testkit.ts";

let fake: Fake;
afterEach(() => fake.cleanup());

/** gh that numbers issues from 1 and accepts everything else. */
function ghStub() {
  let next = 1;
  return (call: ExecCall) => {
    if (call.cmd !== "gh") return undefined;
    if (call.args[0] === "issue" && call.args[1] === "create") {
      return { stdout: `https://github.com/me/arena-mini/issues/${next++}\n` };
    }
    return {};
  };
}

function start(contestant: "labeler" | "cmd") {
  fake = fakeCtx({ respond: ghStub() });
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
    expect(gh2).toEqual(["issue create", "issue edit", "issue create", "issue edit"]);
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
  });
});
