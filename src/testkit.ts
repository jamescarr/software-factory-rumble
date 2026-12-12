import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Ctx, Spawn, SpawnOptions } from "./ctx.ts";
import type { Exec, ExecResult } from "./exec.ts";
import type { RunRecord, TaskRecord } from "./runstate.ts";

export interface ExecCall {
  cmd: string;
  args: string[];
  cwd?: string;
}

export interface SpawnCall {
  cmd: string;
  args: string[];
  opts: SpawnOptions;
}

/** Answers a call, or returns undefined to fall through to "unstubbed" (exit 127). */
export type Responder = (call: ExecCall) => Partial<ExecResult> | undefined;

export interface Fake {
  ctx: Ctx;
  calls: ExecCall[];
  spawned: SpawnCall[];
  /** Fake clock in epoch milliseconds; `sleep` advances it. */
  clock: { ms: number };
  root: string;
  cleanup: () => void;
}

export interface FakeOptions {
  respond?: Responder;
  env?: Record<string, string | undefined>;
  /** Exit code of every spawned process. */
  spawnExit?: number;
  startMs?: number;
}

export function fakeCtx(opts: FakeOptions = {}): Fake {
  const root = mkdtempSync(join(tmpdir(), "rumble-test-"));
  const calls: ExecCall[] = [];
  const spawned: SpawnCall[] = [];
  const clock = { ms: opts.startMs ?? Date.parse("2026-01-01T00:00:00Z") };
  const exec: Exec = async (cmd, args, execOpts) => {
    const call: ExecCall = { cmd, args, cwd: execOpts?.cwd };
    calls.push(call);
    const answer = opts.respond?.(call);
    if (answer) return { code: 0, stdout: "", stderr: "", ...answer };
    return { code: 127, stdout: "", stderr: `unstubbed: ${[cmd, ...args].join(" ")}` };
  };
  const spawn: Spawn = (cmd, args, spawnOpts) => {
    spawned.push({ cmd, args, opts: spawnOpts });
    return { exited: Promise.resolve(opts.spawnExit ?? 0), kill: () => {} };
  };
  const ctx: Ctx = {
    exec,
    spawn,
    env: opts.env ?? {},
    cwd: root,
    now: () => clock.ms,
    sleep: async (ms) => {
      clock.ms += ms;
    },
    progress: () => {},
    root,
    workRoot: join(root, "work"),
  };
  return { ctx, calls, spawned, clock, root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

export function writeTree(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** A two-task pack `mini` (tasks `a` and `b`) plus a label contestant `labeler` and a command contestant `cmd`. */
export function writeFixtures(root: string): void {
  const files: Record<string, string> = {
    "packs/mini/pack.yml": "name: mini\ndescription: Mini pack\ntasks: [a, b]\n",
    "packs/mini/base/package.json": "{}\n",
    "packs/mini/tasks.lock.json": JSON.stringify({ a: { total: 4, base_passed: 1 }, b: { total: 5, base_passed: 0 } }),
    "contestants/labeler/contestant.yml":
      "name: labeler\ndescription: Label trigger\ntrigger:\n  kind: label\n  label: go\narena:\n  labels: [go]\n",
    "contestants/cmd/contestant.yml":
      'name: cmd\ndescription: Command trigger\ntrigger:\n  kind: command\n  concurrency: 2\n  argv: ["tool", "{task_id}", "{issue_number}", "{repo}", "{clone_dir}"]\n',
  };
  for (const [id, title, tier] of [
    ["a", "First task", 1],
    ["b", "Second task", 2],
  ] as const) {
    files[`packs/mini/tasks/${id}/issue.md`] = `---\ntitle: ${title}\ntier: ${tier}\nkind: bug\n---\nBody of ${id}.\n`;
    files[`packs/mini/tasks/${id}/solution.patch`] = "";
    files[`packs/mini/tasks/${id}/hidden/tests/hidden/${id}.test.ts`] = "";
  }
  writeTree(root, files);
}

export function task(over: Partial<TaskRecord> = {}): TaskRecord {
  return {
    tier: 1,
    kind: "bug",
    issue: null,
    fed_at: null,
    triggered_at: null,
    command: null,
    pr: null,
    issue_state: null,
    grade: null,
    ...over,
  };
}

export function runRecord(over: Partial<RunRecord> = {}): RunRecord {
  return {
    id: "mini-labeler-20260101-000000",
    pack: "mini",
    contestant: "labeler",
    control: false,
    model: null,
    repo: "me/arena-mini",
    base_sha: "base000",
    created_at: "2026-01-01T00:00:00.000Z",
    cost_usd: null,
    tasks: { a: task({ tier: 1 }), b: task({ tier: 2 }) },
    landed: null,
    ...over,
  };
}
