import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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

describe("spawn", () => {
  test("kill takes the child's own subprocesses with it", async () => {
    const pidFile = join(dir, "grandchild.pid");
    const proc = defaultCtx().spawn("sh", ["-c", `sleep 300 & echo $! > ${pidFile}; wait`], { logFile: join(dir, "a.log") });
    let grandchild = 0;
    for (let i = 0; i < 50 && grandchild === 0; i++) {
      await Bun.sleep(50);
      grandchild = Number(readFileSync(pidFile, "utf8").trim() || 0);
    }
    expect(grandchild).toBeGreaterThan(0);
    expect(alive(grandchild)).toBe(true);
    proc.kill();
    await proc.exited;
    await Bun.sleep(100);
    expect(alive(grandchild)).toBe(false);
  });

  test("a descendant that ignores SIGTERM is killed after the grace period", async () => {
    const pidFile = join(dir, "stubborn.pid");
    const proc = defaultCtx().spawn("sh", ["-c", `(trap '' TERM; echo $$ > ${pidFile}; sleep 300) & wait`], {
      logFile: join(dir, "b.log"),
    });
    let pid = 0;
    for (let i = 0; i < 50 && pid === 0; i++) {
      await Bun.sleep(50);
      pid = Number(readFileSync(pidFile, "utf8").trim() || 0);
    }
    expect(alive(pid)).toBe(true);
    proc.kill();
    await proc.exited;
    await Bun.sleep(100);
    expect(alive(pid)).toBe(false);
  });

  test("a missing binary exits 127 and output goes to the log", async () => {
    const missing = defaultCtx().spawn("definitely-not-a-binary-xyz", [], { logFile: join(dir, "c.log") });
    expect(await missing.exited).toBe(127);
    const echo = defaultCtx().spawn("sh", ["-c", "echo out; echo err >&2"], { logFile: join(dir, "d.log") });
    expect(await echo.exited).toBe(0);
    expect(readFileSync(join(dir, "d.log"), "utf8")).toContain("out");
    expect(readFileSync(join(dir, "d.log"), "utf8")).toContain("err");
  });
});
