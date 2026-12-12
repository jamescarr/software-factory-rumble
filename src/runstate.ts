import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Ctx, Fail } from "./ctx.ts";

export type CiState = "success" | "failure" | "pending" | "none";
export type PrState = "open" | "merged" | "closed";

export interface PrRecord {
  number: number;
  head_sha: string;
  state: PrState;
  draft: boolean;
  author: string;
  opened_at: string;
  merged_at: string | null;
  /** When `watch` first saw this head sha. */
  last_push_at: string;
  /** When `watch` last saw the head sha or the check state change; drives the quiet rule. */
  last_change_at: string;
  ci: CiState;
  reviews: number;
  commits: number;
}

export interface CommandRecord {
  exit: number | null;
  started_at: string;
  ended_at: string | null;
  timed_out: boolean;
}

export interface DiffStat {
  files: number;
  added: number;
  deleted: number;
}

export interface Grade {
  delivered: boolean;
  passed: number;
  total: number;
  score: number;
  typecheck?: boolean;
  visible?: boolean;
  leak?: boolean;
  diff?: DiffStat;
  build?: "ok" | "install_failed";
}

export interface IssueState {
  state: "open" | "closed";
  reason: string | null;
}

export interface TaskRecord {
  tier: number;
  kind: "bug" | "feature";
  issue: number | null;
  fed_at: string | null;
  /** When the trigger went out: the label was added, or the command started. */
  triggered_at: string | null;
  command: CommandRecord | null;
  pr: PrRecord | null;
  issue_state: IssueState | null;
  grade: Grade | null;
}

export interface LandedRecord {
  head_sha: string;
  tasks: Record<string, number>;
  mean: number;
}

export interface RunRecord {
  id: string;
  pack: string;
  contestant: string;
  control: boolean;
  model: string | null;
  repo: string;
  base_sha: string;
  created_at: string;
  cost_usd: number | null;
  tasks: Record<string, TaskRecord>;
  landed: LandedRecord | null;
}

export function runFile(ctx: Ctx, id: string): string {
  return join(ctx.root, "runs", id, "run.json");
}

/** `<workRoot>/<run-id>/`: clones, worktrees, rendered config, logs. */
export function workDir(ctx: Ctx, id: string): string {
  return join(ctx.workRoot, id);
}

export function loadRun(ctx: Ctx, id: string): RunRecord {
  const file = runFile(ctx, id);
  if (!existsSync(file)) throw new Fail(1, `${id}: no such run (${file})`);
  return JSON.parse(readFileSync(file, "utf8")) as RunRecord;
}

/** Synchronous and atomic (write then rename) so overlapping tasks in one process cannot interleave. */
export function saveRun(ctx: Ctx, run: RunRecord): void {
  const file = runFile(ctx, run.id);
  mkdirSync(join(ctx.root, "runs", run.id), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(run, null, 2)}\n`);
  renameSync(tmp, file);
}

export function iso(ms: number): string {
  return new Date(ms).toISOString();
}

export function minutesSince(fromIso: string, toMs: number): number {
  return (toMs - Date.parse(fromIso)) / 60000;
}
