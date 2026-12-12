import { closeSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { type Exec, type ExecOptions, exec } from "./exec.ts";

export interface SpawnOptions {
  cwd?: string;
  env?: Record<string, string>;
  /** Appended to with both stdout and stderr as the process writes. */
  logFile: string;
}

/** A started long-running process. */
export interface Spawned {
  /** Resolves with the exit code; 127 when the binary is missing. Never rejects. */
  exited: Promise<number>;
  kill: () => void;
}

export type Spawn = (cmd: string, args: string[], opts: SpawnOptions) => Spawned;

/** Everything a subcommand touches outside its arguments; tests replace any of it. */
export interface Ctx {
  exec: Exec;
  spawn: Spawn;
  env: Record<string, string | undefined>;
  /** Working directory of the invoking shell. */
  cwd: string;
  /** Current time in epoch milliseconds. */
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** Progress for a human watching a long wait. Goes to stderr; never parsed. */
  progress: (line: string) => void;
  /** The harness checkout (packs/, contestants/, runs/ live here). */
  root: string;
  /** Clones, worktrees, rendered config and logs: `<workRoot>/<run-id>/`. Never inside `root`. */
  workRoot: string;
}

/**
 * What a subcommand produced. The CLI prints `lines` (text mode) or `json` (`--json`) and exits
 * with `code`. In text mode the last line carries the subcommand's prefix (`ARENA:`, `FEED:` …).
 */
export interface Outcome {
  code: number;
  lines: string[];
  json: unknown;
}

export type Command = (args: string[], ctx: Ctx) => Promise<Outcome>;

/** A handled failure: `message` is the final text line, `code` the exit status. */
export class Fail extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/** Bad arguments: exit 2 with the usage line. */
export class UsageError extends Fail {
  constructor(message: string) {
    super(2, message);
  }
}

/** After a kill, how long the process group gets to react to SIGTERM before it is sent SIGKILL. */
export const KILL_GRACE_MS = 1000;

function signalGroup(pid: number, signal: "SIGTERM" | "SIGKILL"): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is already gone.
  }
}

/**
 * The child leads its own process group, so killing it takes its descendants too: a timed-out
 * zeroshot or a stopped Symphony daemon must not keep pushing to the arena while it is graded.
 * SIGKILL follows on a timer, not on the leader's exit, so a leader that ignores SIGTERM is
 * still stopped; `exited` resolves only after that sweep.
 */
const spawnLogged: Spawn = (cmd, args, opts) => {
  const fd = openSync(opts.logFile, "a");
  let proc: Bun.Subprocess;
  try {
    proc = Bun.spawn([cmd, ...args], {
      cwd: opts.cwd,
      env: opts.env === undefined ? undefined : { ...process.env, ...opts.env },
      stdin: "ignore",
      stdout: fd,
      stderr: fd,
      detached: true,
    });
  } catch {
    closeSync(fd);
    return { exited: Promise.resolve(127), kill: () => {} };
  }
  let killed = false;
  const { promise: swept, resolve: markSwept } = Promise.withResolvers<void>();
  const exited = proc.exited.then(async (code) => {
    closeSync(fd);
    if (killed) await swept;
    return code;
  });
  return {
    exited,
    kill: () => {
      if (killed) return;
      killed = true;
      signalGroup(proc.pid, "SIGTERM");
      setTimeout(() => {
        signalGroup(proc.pid, "SIGKILL");
        markSwept();
      }, KILL_GRACE_MS);
    },
  };
};

export function defaultCtx(): Ctx {
  const env = process.env;
  return {
    exec,
    spawn: spawnLogged,
    env,
    cwd: process.cwd(),
    now: () => Date.now(),
    sleep: (ms) => Bun.sleep(ms),
    progress: (line) => console.error(line),
    root: resolve(import.meta.dir, ".."),
    workRoot: env.RUMBLE_WORK_DIR ?? join(homedir(), ".cache", "rumble"),
  };
}

export type OptionSpec = Record<string, { type: "string" | "boolean"; short?: string }>;

export interface ParsedArgs {
  positionals: string[];
  values: Record<string, string | boolean | undefined>;
}

/** Strict argument parsing; anything unexpected throws UsageError(usage). */
export function parseCommandArgs(
  args: string[],
  usage: string,
  options: OptionSpec,
  positionals: { min: number; max: number },
): ParsedArgs {
  let parsed: { positionals: string[]; values: unknown };
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (err) {
    throw new UsageError(`${err instanceof Error ? err.message : String(err)}\n${usage}`);
  }
  if (parsed.positionals.length < positionals.min || parsed.positionals.length > positionals.max) {
    throw new UsageError(usage);
  }
  return { positionals: parsed.positionals, values: parsed.values as ParsedArgs["values"] };
}

/** Parse a non-negative integer flag value, or throw UsageError(usage). */
export function intFlag(value: string | boolean | undefined, fallback: number, usage: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^\d+$/.test(value)) throw new UsageError(usage);
  return Number(value);
}

function firstLine(text: string): string {
  return text.trim().split("\n")[0] ?? "";
}

/** Run a command and return stdout; non-zero exit throws Fail(1, "<cmd …>: <first stderr line>"). */
export async function run(ctx: Ctx, cmd: string, args: string[], opts?: ExecOptions): Promise<string> {
  const r = await ctx.exec(cmd, args, opts);
  if (r.code !== 0) {
    throw new Fail(1, `${[cmd, ...args].join(" ")}: ${firstLine(r.stderr) || firstLine(r.stdout) || `exit ${r.code}`}`);
  }
  return r.stdout;
}

/** Run a command whose stdout is JSON. */
export async function runJson<T>(ctx: Ctx, cmd: string, args: string[], opts?: ExecOptions): Promise<T> {
  const out = await run(ctx, cmd, args, opts);
  try {
    return JSON.parse(out) as T;
  } catch {
    throw new Fail(1, `${[cmd, ...args].join(" ")}: output is not JSON`);
  }
}

/**
 * Call `probe` every `intervalMs` until it returns a value other than undefined or `timeoutMs`
 * elapses (then undefined). The first probe runs immediately.
 */
export async function poll<T>(
  ctx: Ctx,
  intervalMs: number,
  timeoutMs: number,
  probe: () => Promise<T | undefined>,
): Promise<T | undefined> {
  const deadline = ctx.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (ctx.now() + intervalMs > deadline) return undefined;
    await ctx.sleep(intervalMs);
  }
}
