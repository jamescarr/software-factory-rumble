import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Command, type Ctx, parseCommandArgs } from "./ctx.ts";
import type { RunRecord, TaskRecord } from "./runstate.ts";

const USAGE = "usage: report";
const MINUTE = 60_000;

export interface Summary {
  fed: number;
  delivered: number;
  /** Mean task score over fed tasks; a task without a PR counts 0. */
  hiddenMean: number;
  fullyCorrect: number;
  visibleGreen: number;
  /** `landed.mean`, or null when nothing was merged. */
  landed: number | null;
  falseGreen: number;
  medianMinutesToPr: number | null;
  leaks: number;
}

function fedTasks(run: RunRecord): Array<[string, TaskRecord]> {
  return Object.entries(run.tasks).filter(([, task]) => task.issue !== null);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/** Minutes from filing the issue to opening its PR. */
export function minutesToPr(task: TaskRecord): number | null {
  if (!task.pr || task.fed_at === null) return null;
  return (Date.parse(task.pr.opened_at) - Date.parse(task.fed_at)) / MINUTE;
}

const score = (task: TaskRecord): number => task.grade?.score ?? 0;

/** A task reads as done (PR merged, or issue closed as completed) while its score says it is not. */
export function isFalseGreen(task: TaskRecord): boolean {
  const looksDone = task.pr?.state === "merged" || (task.issue_state?.state === "closed" && task.issue_state.reason === "COMPLETED");
  return looksDone && score(task) < 1;
}

export function summarize(run: RunRecord): Summary {
  const fed = fedTasks(run).map(([, task]) => task);
  const delivered = fed.filter((t) => t.pr !== null);
  const minutes = fed.map(minutesToPr).filter((m): m is number => m !== null);
  return {
    fed: fed.length,
    delivered: delivered.length,
    hiddenMean: fed.length === 0 ? 0 : fed.reduce((sum, t) => sum + score(t), 0) / fed.length,
    fullyCorrect: fed.filter((t) => score(t) === 1).length,
    visibleGreen: delivered.filter((t) => t.grade?.typecheck === true && t.grade.visible === true).length,
    landed: run.landed === null ? null : run.landed.mean,
    falseGreen: fed.filter(isFalseGreen).length,
    medianMinutesToPr: median(minutes),
    leaks: fed.filter((t) => t.grade?.leak === true).length,
  };
}

const pct = (value: number): string => `${Math.round(value * 100)}%`;
const mins = (value: number | null): string => (value === null ? "—" : value.toFixed(1));
const mark = (flag: boolean | undefined): string => (flag === undefined ? "—" : flag ? "yes" : "no");

function prLink(run: RunRecord, task: TaskRecord): string {
  return task.pr ? `[#${task.pr.number}](https://github.com/${run.repo}/pull/${task.pr.number})` : "—";
}

/** `runs/<id>/report.md`: one row per fed task, then a per-tier summary. */
export function renderReport(run: RunRecord): string {
  const s = summarize(run);
  const lines: string[] = [
    `# ${run.id}${run.control ? " (control)" : ""}`,
    "",
    `- Arena: https://github.com/${run.repo}`,
    `- Pack: ${run.pack}; contestant: ${run.contestant}${run.control ? " (control)" : ""}; model: ${run.model ?? "—"}`,
    `- Created: ${run.created_at}`,
    `- Delivered ${s.delivered}/${s.fed}; hidden tests ${pct(s.hiddenMean)}; fully correct ${s.fullyCorrect}/${s.fed}; landed ${s.landed === null ? "—" : pct(s.landed)}; false green ${s.falseGreen}; leaks ${s.leaks}`,
    "",
    "| Task | Tier | Issue | PR | Score | Visible | CI | Merged | Min to PR | Leak |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const [id, task] of fedTasks(run)) {
    const grade = task.grade;
    const visible = grade?.delivered ? mark(grade.typecheck === true && grade.visible === true) : "—";
    const issue = `[#${task.issue}](https://github.com/${run.repo}/issues/${task.issue})`;
    const cells = [
      id,
      task.tier,
      issue,
      prLink(run, task),
      grade ? `${grade.passed}/${grade.total}` : "—",
      visible,
      task.pr?.ci ?? "—",
      task.pr ? mark(task.pr.state === "merged") : "—",
      mins(minutesToPr(task)),
      grade?.delivered ? mark(grade.leak) : "—",
    ];
    lines.push(`| ${cells.join(" | ")} |`);
  }
  lines.push("", "## By tier", "", "| Tier | Tasks | Delivered | Hidden tests | Fully correct |", "| --- | --- | --- | --- | --- |");
  const tiers = [...new Set(fedTasks(run).map(([, t]) => t.tier))].sort((a, b) => a - b);
  for (const tier of tiers) {
    const inTier = fedTasks(run).map(([, t]) => t).filter((t) => t.tier === tier);
    const mean = inTier.reduce((sum, t) => sum + score(t), 0) / inTier.length;
    lines.push(
      `| ${tier} | ${inTier.length} | ${inTier.filter((t) => t.pr !== null).length} | ${pct(mean)} | ${inTier.filter((t) => score(t) === 1).length} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/** `LEADERBOARD.md`: one row per run, newest first, controls marked. */
export function renderLeaderboard(runs: RunRecord[]): string {
  const rows = [...runs].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const lines = [
    "# Leaderboard",
    "",
    "Runs, newest first. Controls are marked `(control)`. See each run's report for the per-task table.",
    "",
    "| Run | Contestant | Delivered | Hidden tests | Fully correct | Visible green | Landed | False green | Median min to PR | Leaks | Model | Cost |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const run of rows) {
    const s = summarize(run);
    lines.push(
      `| [${run.id}](runs/${run.id}/report.md) | ${run.contestant}${run.control ? " (control)" : ""} | ${s.delivered}/${s.fed} | ${pct(s.hiddenMean)} | ${s.fullyCorrect}/${s.fed} | ${s.visibleGreen}/${s.delivered} | ${s.landed === null ? "—" : pct(s.landed)} | ${s.falseGreen} | ${mins(s.medianMinutesToPr)} | ${s.leaks} | ${run.model ?? "—"} | ${run.cost_usd === null ? "—" : `$${run.cost_usd.toFixed(2)}`} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/** Every `runs/*\/run.json` that has been graded. */
export function loadGradedRuns(ctx: Ctx): RunRecord[] {
  const dir = join(ctx.root, "runs");
  if (!existsSync(dir)) return [];
  const runs: RunRecord[] = [];
  for (const entry of readdirSync(dir)) {
    const file = join(dir, entry, "run.json");
    if (!existsSync(file)) continue;
    const run = JSON.parse(readFileSync(file, "utf8")) as RunRecord;
    if (Object.values(run.tasks).some((t) => t.grade !== null)) runs.push(run);
  }
  return runs;
}

/** Write every report and the leaderboard; returns how many runs they cover. */
export function writeReports(ctx: Ctx): number {
  const runs = loadGradedRuns(ctx);
  for (const run of runs) writeFileSync(join(ctx.root, "runs", run.id, "report.md"), renderReport(run));
  writeFileSync(join(ctx.root, "LEADERBOARD.md"), renderLeaderboard(runs));
  return runs.length;
}

export const reportCommand: Command = async (args, ctx) => {
  parseCommandArgs(args, USAGE, {}, { min: 0, max: 0 });
  const count = writeReports(ctx);
  return { code: 0, lines: [`REPORT: ${count} runs`], json: { runs: count } };
};
