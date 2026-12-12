import { describe, expect, test } from "bun:test";
import { Fail } from "./ctx.ts";
import { referencedVariables, render } from "./template.ts";

const vars = { values: { repo: "me/arena", issue_number: "7" }, env: { MODEL: "opus", EMPTY: "" } };

describe("render", () => {
  test("substitutes plain and env variables", () => {
    expect(render("{repo}#{issue_number} on {env:MODEL}", vars)).toBe("me/arena#7 on opus");
  });

  test("an unknown variable is a failure naming it", () => {
    expect(() => render("clone {nope}", vars)).toThrow(Fail);
    expect(() => render("clone {nope}", vars)).toThrow("{nope}");
  });

  test("an unset or empty env variable is a failure naming it", () => {
    expect(() => render("{env:MISSING}", vars)).toThrow("MISSING");
    expect(() => render("{env:EMPTY}", vars)).toThrow("EMPTY");
  });

  test("Liquid-style braces, flow mappings and JSON objects are left alone", () => {
    const text = 'Title: {{ issue.title }} {{issue}} policy: { type: workspaceWrite } {"a": 1}';
    expect(render(text, vars)).toBe(text);
  });

  test("referencedVariables lists what a text needs", () => {
    expect(referencedVariables("{repo} {env:MODEL} {{ x }} {gh_token}")).toEqual(["repo", "env:MODEL", "gh_token"]);
  });
});
