import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { type Command, type Ctx, Fail, parseCommandArgs, run } from "./ctx.ts";
import { type TemplateVars, referencedVariables } from "./template.ts";

export interface FileMap {
  from: string;
  to: string;
}

export interface Trigger {
  kind: "label" | "command";
  /** The label a `label` trigger adds to the issue. */
  label: string | null;
  /** The templated command a `command` trigger runs in a fresh clone. */
  argv: string[];
  timeout_minutes: number;
  concurrency: number;
}

export interface DaemonConfig {
  argv: string[];
  cwd: string | null;
  env: Record<string, string>;
}

export interface Contestant {
  name: string;
  description: string;
  control: boolean;
  /** Templated; recorded in run.json and reports only. */
  model: string | null;
  requires: { bins: string[]; env: string[] };
  arena: { overlay: FileMap[]; secrets: string[]; labels: string[]; manual: string | null };
  render: FileMap[];
  trigger: Trigger;
  daemon: DaemonConfig | null;
  dir: string;
}

export function contestantDir(ctx: Ctx, name: string): string {
  return join(ctx.root, "contestants", name);
}

/** Walks a parsed YAML value, failing with the file and dotted key of the first problem. */
class Reader {
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
  }

  fail(path: string, expected: string): never {
    throw new Fail(1, `${this.file}: ${path} must be ${expected}`);
  }

  object(value: unknown, path: string, allowed: string[] | null): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) this.fail(path === "" ? "(root)" : path, "a mapping");
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (allowed && !allowed.includes(key)) throw new Fail(1, `${this.file}: unknown key "${path === "" ? key : `${path}.${key}`}"`);
    }
    return record;
  }

  string(value: unknown, path: string): string {
    if (typeof value !== "string" || value === "") this.fail(path, "a non-empty string");
    return value as string;
  }

  optString(value: unknown, path: string): string | null {
    return value === undefined || value === null ? null : this.string(value, path);
  }

  bool(value: unknown, path: string, fallback: boolean): boolean {
    if (value === undefined) return fallback;
    if (typeof value !== "boolean") this.fail(path, "true or false");
    return value as boolean;
  }

  positiveInt(value: unknown, path: string, fallback: number): number {
    if (value === undefined) return fallback;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1) this.fail(path, "a positive integer");
    return value as number;
  }

  strings(value: unknown, path: string): string[] {
    if (value === undefined) return [];
    if (!Array.isArray(value)) this.fail(path, "a list of strings");
    return (value as unknown[]).map((item, i) => this.string(item, `${path}[${i}]`));
  }

  fileMaps(value: unknown, path: string): FileMap[] {
    if (value === undefined) return [];
    if (!Array.isArray(value)) this.fail(path, "a list of {from, to}");
    return (value as unknown[]).map((item, i) => {
      const entry = this.object(item, `${path}[${i}]`, ["from", "to"]);
      return { from: this.string(entry.from, `${path}[${i}].from`), to: this.string(entry.to, `${path}[${i}].to`) };
    });
  }
}

/** Load `contestants/<name>/contestant.yml`; an unknown key or a wrong type is a Fail naming it. */
export function loadContestant(ctx: Ctx, name: string): Contestant {
  const dir = contestantDir(ctx, name);
  const file = join(dir, "contestant.yml");
  if (!existsSync(file)) throw new Fail(1, `contestant: missing ${file}`);
  const r = new Reader(file);
  const doc = r.object(parseYaml(readFileSync(file, "utf8")), "", [
    "name",
    "description",
    "control",
    "model",
    "requires",
    "arena",
    "render",
    "trigger",
    "daemon",
  ]);
  const declared = r.string(doc.name, "name");
  if (declared !== name) throw new Fail(1, `${file}: name must be "${name}"`);
  const requires = r.object(doc.requires ?? {}, "requires", ["bins", "env"]);
  const arena = r.object(doc.arena ?? {}, "arena", ["overlay", "secrets", "labels", "manual"]);
  const trig = r.object(doc.trigger, "trigger", ["kind", "label", "argv", "timeout_minutes", "concurrency"]);

  const kind = trig.kind;
  if (kind !== "label" && kind !== "command") r.fail("trigger.kind", "label or command");
  const trigger: Trigger = {
    kind: kind as "label" | "command",
    label: r.optString(trig.label, "trigger.label"),
    argv: r.strings(trig.argv, "trigger.argv"),
    timeout_minutes: r.positiveInt(trig.timeout_minutes, "trigger.timeout_minutes", 60),
    concurrency: r.positiveInt(trig.concurrency, "trigger.concurrency", 1),
  };
  if (trigger.kind === "label" && trigger.label === null) r.fail("trigger.label", "set for a label trigger");
  if (trigger.kind === "command" && trigger.argv.length === 0) r.fail("trigger.argv", "non-empty for a command trigger");

  let daemon: DaemonConfig | null = null;
  if (doc.daemon !== undefined && doc.daemon !== null) {
    const d = r.object(doc.daemon, "daemon", ["argv", "cwd", "env"]);
    const envDoc = r.object(d.env ?? {}, "daemon.env", null);
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(envDoc)) env[key] = r.string(value, `daemon.env.${key}`);
    daemon = { argv: r.strings(d.argv, "daemon.argv"), cwd: r.optString(d.cwd, "daemon.cwd"), env };
    if (daemon.argv.length === 0) r.fail("daemon.argv", "a non-empty list");
  }

  return {
    name,
    description: r.string(doc.description, "description"),
    control: r.bool(doc.control, "control", false),
    model: r.optString(doc.model, "model"),
    requires: { bins: r.strings(requires.bins, "requires.bins"), env: r.strings(requires.env, "requires.env") },
    arena: {
      overlay: r.fileMaps(arena.overlay, "arena.overlay"),
      secrets: r.strings(arena.secrets, "arena.secrets"),
      labels: r.strings(arena.labels, "arena.labels"),
      manual: r.optString(arena.manual, "arena.manual"),
    },
    render: r.fileMaps(doc.render, "render"),
    trigger,
    daemon,
    dir,
  };
}

export interface VarSource {
  runId: string;
  repo: string;
  packName: string;
  /** Set for per-issue templates (`trigger.argv`). */
  task?: { id: string; issueNumber: number; cloneDir: string };
}

/**
 * Variables for rendering `texts`. `{gh_token}` costs a `gh auth token` call, so it is looked up
 * only when one of the texts mentions it.
 */
export async function buildVars(ctx: Ctx, source: VarSource, texts: string[]): Promise<TemplateVars> {
  const values: Record<string, string> = {
    repo: source.repo,
    work_dir: join(ctx.workRoot, source.runId),
    pack_dir: join(ctx.root, "packs", source.packName),
    harness_root: ctx.root,
  };
  if (source.task) {
    values.task_id = source.task.id;
    values.issue_number = String(source.task.issueNumber);
    values.issue_url = `https://github.com/${source.repo}/issues/${source.task.issueNumber}`;
    values.clone_dir = source.task.cloneDir;
  }
  if (texts.some((text) => referencedVariables(text).includes("gh_token"))) {
    values.gh_token = (await run(ctx, "gh", ["auth", "token"])).trim();
  }
  return { values, env: ctx.env };
}

export interface DoctorReport {
  lines: string[];
  missing: string[];
}

/** One line per requirement; `missing` names the failed ones (`bin:zeroshot`, `env:A|B`, `gh-auth`). */
export async function doctorChecks(ctx: Ctx, contestant: Contestant): Promise<DoctorReport> {
  const lines: string[] = [];
  const missing: string[] = [];
  const path = ctx.env.PATH ?? "";
  for (const bin of ["git", "gh", ...contestant.requires.bins]) {
    const found = Bun.which(bin, { PATH: path });
    lines.push(found ? `ok bin ${bin} (${found})` : `missing bin ${bin}`);
    if (!found) missing.push(`bin:${bin}`);
  }
  for (const entry of contestant.requires.env) {
    const names = entry.split("|");
    const set = names.find((n) => (ctx.env[n] ?? "") !== "");
    lines.push(set ? `ok env ${set}` : `missing env ${entry}`);
    if (!set) missing.push(`env:${entry}`);
  }
  const auth = await ctx.exec("gh", ["auth", "status"]);
  lines.push(auth.code === 0 ? "ok gh auth" : "missing gh auth (run gh auth login)");
  if (auth.code !== 0) missing.push("gh-auth");
  return { lines, missing };
}

export function doctorVerdict(report: DoctorReport): string {
  return report.missing.length === 0 ? "DOCTOR: ready" : `DOCTOR: needs ${report.missing.join(", ")}`;
}

const DOCTOR_USAGE = "usage: doctor <contestant>";

export const doctorCommand: Command = async (args, ctx) => {
  const { positionals } = parseCommandArgs(args, DOCTOR_USAGE, {}, { min: 1, max: 1 });
  const contestant = loadContestant(ctx, positionals[0] as string);
  const report = await doctorChecks(ctx, contestant);
  return {
    code: report.missing.length === 0 ? 0 : 1,
    lines: [...report.lines, doctorVerdict(report)],
    json: { contestant: contestant.name, ready: report.missing.length === 0, missing: report.missing },
  };
};
