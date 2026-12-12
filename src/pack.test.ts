import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { loadPack } from "./pack.ts";
import { type Fake, fakeCtx, writeFixtures, writeTree } from "./testkit.ts";

let fake: Fake;
afterEach(() => fake.cleanup());

describe("loadPack", () => {
  test("loads tasks in pack.yml order with issue front matter", () => {
    fake = fakeCtx();
    writeFixtures(fake.root);
    const pack = loadPack(fake.ctx, "mini");
    expect(pack.taskIds).toEqual(["a", "b"]);
    expect(pack.tasks.b).toMatchObject({ title: "Second task", tier: 2, kind: "bug", body: "Body of b." });
  });

  test("a missing file is a failure naming the path", () => {
    fake = fakeCtx();
    writeFixtures(fake.root);
    rmSync(join(fake.root, "packs/mini/tasks/b/solution.patch"));
    expect(() => loadPack(fake.ctx, "mini")).toThrow("tasks/b/solution.patch");
  });

  test("a tier outside 1-4 is rejected", () => {
    fake = fakeCtx();
    writeFixtures(fake.root);
    writeTree(fake.root, { "packs/mini/tasks/a/issue.md": "---\ntitle: t\ntier: 5\nkind: bug\n---\nbody\n" });
    expect(() => loadPack(fake.ctx, "mini")).toThrow("tier must be an integer 1-4");
  });
});
