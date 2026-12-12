import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Ctx } from "./ctx.ts";
import { type TestCounts, parseVitestJson } from "./vitest.ts";

const MINUTE = 60_000;

/** `npm ci`; false on any failure or after 10 minutes. */
export async function installDeps(ctx: Ctx, dir: string): Promise<boolean> {
  const r = await ctx.exec("npm", ["ci", "--no-audit", "--no-fund"], { cwd: dir, timeoutMs: 10 * MINUTE });
  return r.code === 0;
}

export interface VisibleResult {
  typecheck: boolean;
  visible: boolean;
}

/** The pack's fixed visible checks: `npm run typecheck`, then `npm test`. */
export async function runVisible(ctx: Ctx, dir: string): Promise<VisibleResult> {
  const typecheck = await ctx.exec("npm", ["run", "typecheck"], { cwd: dir, timeoutMs: 5 * MINUTE });
  const visible = await ctx.exec("npm", ["test"], { cwd: dir, timeoutMs: 5 * MINUTE });
  return { typecheck: typecheck.code === 0, visible: visible.code === 0 };
}

export interface HeldOutResult {
  code: number;
  counts: TestCounts;
}

/** Run one task's held-out suite (already copied into `dir`) and count its assertions. */
export async function runHeldOut(ctx: Ctx, dir: string, taskId: string, outFile: string): Promise<HeldOutResult> {
  mkdirSync(dirname(outFile), { recursive: true });
  const r = await ctx.exec(
    "npx",
    ["vitest", "run", `tests/hidden/${taskId}.test.ts`, "--reporter=json", `--outputFile=${outFile}`],
    { cwd: dir, timeoutMs: 5 * MINUTE },
  );
  const counts = existsSync(outFile) ? parseVitestJson(readFileSync(outFile, "utf8")) : { passed: 0, total: 0 };
  return { code: r.code, counts };
}

/** Copy a task's `hidden/**` (paths relative to the arena root) into `dir`. */
export function copyHidden(taskDir: string, dir: string): void {
  cpSync(join(taskDir, "hidden"), dir, { recursive: true });
}

/** Put the pack's own vitest config back: a contestant must not narrow `include` or add setup files. */
export function restoreConfig(baseConfig: string, dir: string): void {
  copyFileSync(baseConfig, join(dir, "vitest.config.ts"));
}

/** Drop every change to tracked files and every untracked file except `node_modules`. */
export async function cleanTree(ctx: Ctx, dir: string): Promise<void> {
  await ctx.exec("git", ["checkout", "--", "."], { cwd: dir });
  await ctx.exec("git", ["clean", "-fd", "-e", "node_modules"], { cwd: dir });
}
