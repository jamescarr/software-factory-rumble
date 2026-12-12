import { afterEach, describe, expect, test } from "bun:test";
import { doctorChecks, doctorVerdict, loadContestant } from "./contestant.ts";
import { Fail } from "./ctx.ts";
import { type Fake, type FakeOptions, fakeCtx, writeFixtures, writeTree } from "./testkit.ts";

let fake: Fake;
afterEach(() => fake.cleanup());

function setup(opts?: FakeOptions): Fake {
  fake = fakeCtx(opts);
  writeFixtures(fake.root);
  return fake;
}

describe("loadContestant", () => {
  test("fills in defaults", () => {
    const { ctx } = setup();
    const c = loadContestant(ctx, "cmd");
    expect(c.control).toBe(false);
    expect(c.trigger).toMatchObject({ kind: "command", concurrency: 2, timeout_minutes: 60, label: null });
    expect(c.daemon).toBeNull();
    expect(c.requires).toEqual({ bins: [], env: [] });
  });

  test("an unknown key is rejected and named", () => {
    const { ctx, root } = setup();
    writeTree(root, { "contestants/bad/contestant.yml": "name: bad\ndescription: d\ntrigger: { kind: label, label: x }\nbogus: 1\n" });
    expect(() => loadContestant(ctx, "bad")).toThrow('unknown key "bogus"');
  });

  test("an unknown nested key is named with its path", () => {
    const { ctx, root } = setup();
    writeTree(root, {
      "contestants/bad/contestant.yml": "name: bad\ndescription: d\ntrigger: { kind: label, label: x, retries: 3 }\n",
    });
    expect(() => loadContestant(ctx, "bad")).toThrow('unknown key "trigger.retries"');
  });

  test("a wrong type names the key", () => {
    const { ctx, root } = setup();
    writeTree(root, {
      "contestants/bad/contestant.yml": "name: bad\ndescription: d\ncontrol: yes please\ntrigger: { kind: label, label: x }\n",
    });
    expect(() => loadContestant(ctx, "bad")).toThrow(Fail);
    expect(() => loadContestant(ctx, "bad")).toThrow("control must be true or false");
  });

  test("a label trigger needs a label and a command trigger needs argv", () => {
    const { ctx, root } = setup();
    writeTree(root, {
      "contestants/nolabel/contestant.yml": "name: nolabel\ndescription: d\ntrigger: { kind: label }\n",
      "contestants/noargv/contestant.yml": "name: noargv\ndescription: d\ntrigger: { kind: command }\n",
    });
    expect(() => loadContestant(ctx, "nolabel")).toThrow("trigger.label");
    expect(() => loadContestant(ctx, "noargv")).toThrow("trigger.argv");
  });
});

describe("doctor", () => {
  test("names every missing requirement in the verdict", async () => {
    const { ctx, root } = setup({ env: { PATH: "" }, respond: () => ({ code: 1 }) });
    writeTree(root, {
      "contestants/needy/contestant.yml":
        "name: needy\ndescription: d\nrequires:\n  bins: [zeroshot]\n  env: [A, 'B|C']\ntrigger: { kind: label, label: x }\n",
    });
    const report = await doctorChecks(ctx, loadContestant(ctx, "needy"));
    expect(doctorVerdict(report)).toBe("DOCTOR: needs bin:git, bin:gh, bin:zeroshot, env:A, env:B|C, gh-auth");
  });

  test("any one of an A|B group is enough", async () => {
    const { ctx, root } = setup({ env: { PATH: "/usr/bin:/bin:/opt/homebrew/bin", C: "x" }, respond: () => ({ code: 0 }) });
    writeTree(root, {
      "contestants/needy/contestant.yml":
        "name: needy\ndescription: d\nrequires:\n  env: ['B|C']\ntrigger: { kind: label, label: x }\n",
    });
    const report = await doctorChecks(ctx, loadContestant(ctx, "needy"));
    expect(report.missing.filter((m) => m.startsWith("env"))).toEqual([]);
  });
});
