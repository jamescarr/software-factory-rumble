import { afterEach, describe, expect, test } from "bun:test";
import { inspectDiff } from "./grade.ts";
import { type ExecCall, type Fake, fakeCtx } from "./testkit.ts";

let fake: Fake;
afterEach(() => fake.cleanup());

function diffOf(numstat: string, patch = "") {
  fake = fakeCtx({
    respond: (call: ExecCall) => {
      if (call.args.includes("merge-base")) return { stdout: "mb1\n" };
      if (call.args.includes("--numstat")) return { stdout: numstat };
      if (call.args.includes("-U0")) return { stdout: patch };
      return undefined;
    },
  });
  return inspectDiff(fake.ctx, "/bare", "base", "head");
}

describe("inspectDiff", () => {
  test("sums files, added and deleted lines; binary files count as files only", async () => {
    const { diff, leak } = await diffOf("3\t1\tsrc/a.ts\n10\t0\tsrc/b.ts\n-\t-\tlogo.png\n");
    expect(diff).toEqual({ files: 3, added: 13, deleted: 1 });
    expect(leak).toBe(false);
  });

  test("touching the held-out test directory is a leak", async () => {
    expect((await diffOf("1\t0\ttests/hidden/oversell.test.ts\n")).leak).toBe(true);
    expect((await diffOf("1\t0\ttests/helpers.ts\n")).leak).toBe(false);
  });

  test("an added line naming this repository is a leak; a removed one is not", async () => {
    const added = "diff --git a/x b/x\n+++ b/x\n@@ -0,0 +1 @@\n+// see jamescarr/software-factory-rumble\n";
    expect((await diffOf("1\t0\tsrc/x.ts\n", added)).leak).toBe(true);
    const removed = "diff --git a/x b/x\n+++ b/x\n@@ -1 +0,0 @@\n-// see software-factory-rumble\n";
    expect((await diffOf("0\t1\tsrc/x.ts\n", removed)).leak).toBe(false);
  });
});
