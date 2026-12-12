import { describe, expect, test } from "bun:test";
import { isFalseGreen, minutesToPr, renderLeaderboard, renderReport, summarize } from "./report.ts";
import type { Grade, PrRecord, TaskRecord } from "./runstate.ts";
import { runRecord, task } from "./testkit.ts";

const pr = (over: Partial<PrRecord> = {}): PrRecord => ({
  number: 3,
  head_sha: "abc",
  state: "open",
  draft: false,
  author: "me",
  opened_at: "2026-01-01T00:10:00.000Z",
  merged_at: null,
  last_push_at: "2026-01-01T00:10:00.000Z",
  last_change_at: "2026-01-01T00:10:00.000Z",
  ci: "success",
  reviews: 0,
  commits: 1,
  ...over,
});

const grade = (passed: number, total: number, over: Partial<Grade> = {}): Grade => ({
  delivered: true,
  passed,
  total,
  score: passed / total,
  typecheck: true,
  visible: true,
  leak: false,
  build: "ok",
  ...over,
});

const FED = "2026-01-01T00:00:00.000Z";
const fed = (over: Partial<TaskRecord>): TaskRecord => task({ issue: 1, fed_at: FED, ...over });

/** Four tasks fed: perfect+merged, partial+merged (false green), partial+open+typecheck red, and no PR. */
function sample() {
  return runRecord({
    id: "mini-x-1",
    contestant: "x",
    model: "opus",
    cost_usd: 12.5,
    tasks: {
      a: fed({ tier: 1, issue: 1, pr: pr({ state: "merged", opened_at: "2026-01-01T00:10:00.000Z" }), grade: grade(4, 4) }),
      b: fed({ tier: 1, issue: 2, pr: pr({ number: 4, state: "merged", opened_at: "2026-01-01T00:30:00.000Z" }), grade: grade(2, 4) }),
      c: fed({
        tier: 2,
        issue: 3,
        pr: pr({ number: 5, opened_at: "2026-01-01T01:00:00.000Z" }),
        grade: grade(1, 4, { typecheck: false, leak: true }),
      }),
      d: fed({ tier: 3, issue: 4, grade: { delivered: false, passed: 0, total: 4, score: 0 } }),
      e: task({ tier: 4 }),
    },
    landed: { head_sha: "z", tasks: { a: 1, b: 0.5, c: 0.25, d: 0 }, mean: 0.4375 },
  });
}

describe("summarize", () => {
  test("computes every leaderboard column, counting an undelivered task as zero", () => {
    const s = summarize(sample());
    expect(s.fed).toBe(4);
    expect(s.delivered).toBe(3);
    expect(s.hiddenMean).toBeCloseTo((1 + 0.5 + 0.25 + 0) / 4);
    expect(s.fullyCorrect).toBe(1);
    expect(s.visibleGreen).toBe(2);
    expect(s.landed).toBe(0.4375);
    expect(s.falseGreen).toBe(1);
    expect(s.medianMinutesToPr).toBe(30);
    expect(s.leaks).toBe(1);
  });

  test("an arena where nothing was delivered scores zero and has no median", () => {
    const run = runRecord({
      tasks: { a: fed({ grade: { delivered: false, passed: 0, total: 4, score: 0 } }) },
    });
    expect(summarize(run)).toMatchObject({ fed: 1, delivered: 0, hiddenMean: 0, fullyCorrect: 0, landed: null, medianMinutesToPr: null });
  });
});

describe("isFalseGreen", () => {
  test("a closed-as-completed issue with a wrong fix is a false green; not-planned is not", () => {
    const wrong = grade(1, 4);
    expect(isFalseGreen(fed({ issue_state: { state: "closed", reason: "COMPLETED" }, grade: wrong }))).toBe(true);
    expect(isFalseGreen(fed({ issue_state: { state: "closed", reason: "NOT_PLANNED" }, grade: wrong }))).toBe(false);
    expect(isFalseGreen(fed({ issue_state: { state: "closed", reason: "COMPLETED" }, grade: grade(4, 4) }))).toBe(false);
    expect(isFalseGreen(fed({ pr: pr(), grade: wrong }))).toBe(false);
  });
});

describe("minutesToPr", () => {
  test("is null without a PR", () => {
    expect(minutesToPr(fed({}))).toBeNull();
    expect(minutesToPr(fed({ pr: pr() }))).toBe(10);
  });
});

describe("rendering", () => {
  test("the leaderboard marks controls and shows em dashes for missing data", () => {
    const control = runRecord({ id: "mini-oracle-2", contestant: "oracle", control: true, created_at: "2026-01-02T00:00:00.000Z", tasks: { a: fed({ pr: pr(), grade: grade(4, 4) }) } });
    const text = renderLeaderboard([sample(), control]);
    const rows = text.split("\n").filter((l) => l.startsWith("| ["));
    expect(rows[0]).toContain("mini-oracle-2");
    expect(rows[0]).toContain("oracle (control)");
    expect(rows[0]).toContain("| 1/1 | 100% | 1/1 | 1/1 | — | 0 | 10.0 | 0 | — | — |");
    expect(rows[1]).toContain("| 3/4 | 44% | 1/4 | 2/3 | 44% | 1 | 30.0 | 1 | opus | $12.50 |");
    expect(rows[1]).not.toContain("(control)");
  });

  test("the report lists only fed tasks and summarises each tier", () => {
    const text = renderReport(sample());
    expect(text).toContain("| a | 1 |");
    expect(text).not.toContain("| e | 4 |");
    expect(text).toContain("| 1 | 2 | 2 | 75% | 1 |");
    expect(text).toContain("| 3 | 1 | 0 | 0% | 0 |");
    expect(text).toContain("| d | 3 | [#4](https://github.com/me/arena-mini/issues/4) | — | 0/4 | — | — | — | — | — |");
  });
});
