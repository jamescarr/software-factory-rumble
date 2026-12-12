import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { loadContestant } from "./contestant.ts";
import { defaultCtx } from "./ctx.ts";
import { referencedVariables, render } from "./template.ts";

// The shipped contestants must load and every template they carry must render with the
// variables the harness provides, or arena-create would fail halfway through a paid round.
const ctx = defaultCtx();
const names = readdirSync(join(ctx.root, "contestants"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

const values = {
  repo: "me/arena-x",
  work_dir: "/work/x",
  pack_dir: "/packs/x",
  harness_root: "/harness",
  task_id: "t",
  issue_number: "4",
  issue_url: "https://github.com/me/arena-x/issues/4",
  clone_dir: "/work/x/clones/t",
  gh_token: "token",
};

function envFor(texts: string[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const text of texts) for (const name of referencedVariables(text)) if (name.startsWith("env:")) env[name.slice(4)] = "set";
  return env;
}

describe("shipped contestants", () => {
  test("there are the controls and the round-1 entries", () => {
    expect(names).toEqual(
      expect.arrayContaining(["oracle", "noop", "claude-action", "zeroshot", "symphony", "warp-factories", "warp-oz-action"]),
    );
  });

  for (const name of names) {
    test(`${name}: loads and renders every template`, () => {
      const contestant = loadContestant(ctx, name);
      const texts = [
        ...contestant.render.map((f) => readFileSync(join(contestant.dir, f.from), "utf8")),
        ...contestant.trigger.argv,
        ...(contestant.daemon ? [...contestant.daemon.argv, contestant.daemon.cwd ?? "", ...Object.values(contestant.daemon.env)] : []),
        contestant.arena.manual ?? "",
        contestant.model ?? "",
      ];
      const vars = { values, env: envFor(texts) };
      for (const text of texts) expect(() => render(text, vars)).not.toThrow();
      for (const file of [...contestant.render, ...contestant.arena.overlay]) {
        expect(() => readFileSync(join(contestant.dir, file.from), "utf8")).not.toThrow();
      }
    });
  }

  test("the zeroshot runtime config renders to valid JSON naming the model", () => {
    const contestant = loadContestant(ctx, "zeroshot");
    const text = readFileSync(join(contestant.dir, "runtime.json.tmpl"), "utf8");
    const out = JSON.parse(render(text, { values, env: { RUMBLE_ZEROSHOT_MODEL: "opus-x" } }));
    expect(out).toEqual({ harness: "claude", provider: "anthropic", model: "opus-x" });
  });

  test("the symphony workflow keeps its Liquid placeholders and fills in the repo", () => {
    const contestant = loadContestant(ctx, "symphony");
    const out = render(readFileSync(join(contestant.dir, "WORKFLOW.md.tmpl"), "utf8"), { values, env: {} });
    expect(out).toContain("repo: me/arena-x");
    expect(out).toContain("{{ issue.identifier }}");
    expect(out).toContain("root: /work/x/symphony");
    expect(out).toContain("POST `/repos/me/arena-x/pulls`");
  });
});
