import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultCtx } from "./ctx.ts";

const dir = mkdtempSync(join(tmpdir(), "rumble-spawn-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// These tests start real processes, so they wait on real files and clocks: there is nothing to fake.
async function pidFrom(file: string): Promise<number> {
  for (let i = 0; i < 100; i++) {
    const pid = Number(existsSync(file) ? readFileSync(file, "utf8").trim() : 0);
    if (pid > 0) return pid;
    await Bun.sleep(50);
  }
  throw new Error(`${file}: the process never wrote its pid`);
}

/** SIGKILL is asynchronous: give the kernel a moment to reap before calling it alive. */
async function goneWithin(ms: number, pid: number): Promise<boolean> {
  for (let waited = 0; waited <= ms; waited += 25) {
    if (!alive(pid)) return true;
    await Bun.sleep(25);
  }
  return false;
}

describe("spawn", () => {
  test("kill takes the child's own subprocesses with it", async () => {
    const pidFile = join(dir, "grandchild.pid");
    const proc = defaultCtx().spawn("sh", ["-c", `sleep 300 & echo $! > ${pidFile}; wait`], { logFile: join(dir, "a.log") });
    const grandchild = await pidFrom(pidFile);
    expect(grandchild).toBeGreaterThan(0);
    expect(alive(grandchild)).toBe(true);
    proc.kill();
    await proc.exited;
    expect(await goneWithin(1000, grandchild)).toBe(true);
  });

  test("a descendant that ignores SIGTERM is killed after the grace period", async () => {
    const pidFile = join(dir, "stubborn.pid");
    const proc = defaultCtx().spawn("sh", ["-c", `(trap '' TERM; echo $$ > ${pidFile}; sleep 300) & wait`], {
      logFile: join(dir, "b.log"),
    });
    const pid = await pidFrom(pidFile);
    expect(alive(pid)).toBe(true);
    proc.kill();
    await proc.exited;
    expect(await goneWithin(1000, pid)).toBe(true);
  });

  test("a leader that ignores SIGTERM is still killed, so exited resolves", async () => {
    const pidFile = join(dir, "leader.pid");
    const proc = defaultCtx().spawn("sh", ["-c", `trap '' TERM; echo $$ > ${pidFile}; sleep 300`], {
      logFile: join(dir, "e.log"),
    });
    const leader = await pidFrom(pidFile);
    expect(alive(leader)).toBe(true);
    proc.kill();
    await proc.exited;
    expect(await goneWithin(1000, leader)).toBe(true);
  }, 5000);

  test("a missing binary exits 127 and output goes to the log", async () => {
    const missing = defaultCtx().spawn("definitely-not-a-binary-xyz", [], { logFile: join(dir, "c.log") });
    expect(await missing.exited).toBe(127);
    const echo = defaultCtx().spawn("sh", ["-c", "echo out; echo err >&2"], { logFile: join(dir, "d.log") });
    expect(await echo.exited).toBe(0);
    expect(readFileSync(join(dir, "d.log"), "utf8")).toContain("out");
    expect(readFileSync(join(dir, "d.log"), "utf8")).toContain("err");
  });
});
