import { describe, expect, test } from "bun:test";
import { parseVitestJson } from "./vitest.ts";

const suite = (statuses: string[]) => ({ assertionResults: statuses.map((status) => ({ status })) });

describe("parseVitestJson", () => {
  test("counts passed and all assertions across files", () => {
    const text = JSON.stringify({ testResults: [suite(["passed", "passed", "failed"]), suite(["passed", "skipped"])] });
    expect(parseVitestJson(text)).toEqual({ passed: 3, total: 5 });
  });

  test("a suite that failed to import contributes nothing", () => {
    const text = JSON.stringify({ testResults: [{ status: "failed", message: "Cannot find module", assertionResults: [] }] });
    expect(parseVitestJson(text)).toEqual({ passed: 0, total: 0 });
  });

  test("an empty, missing or malformed report is zero of zero", () => {
    expect(parseVitestJson("")).toEqual({ passed: 0, total: 0 });
    expect(parseVitestJson("not json")).toEqual({ passed: 0, total: 0 });
    expect(parseVitestJson("{}")).toEqual({ passed: 0, total: 0 });
  });
});
