#!/usr/bin/env bun
// The oracle control contestant. Runs inside a fresh clone of the arena: applies the pack's
// reference fix for one issue, pushes a branch and opens a pull request. Never merges.
import { join } from "node:path";
import { defaultCtx, run } from "./ctx.ts";
import { readIssue } from "./pack.ts";

const [packDir, taskId, issueNumber] = process.argv.slice(2);
if (!packDir || !taskId || !issueNumber) {
  console.error("usage: oracle.ts <pack_dir> <task_id> <issue_number>");
  process.exit(2);
}

const ctx = defaultCtx();
const taskDir = join(packDir, "tasks", taskId);
const title = readIssue(join(taskDir, "issue.md")).title;
const branch = `oracle/issue-${issueNumber}`;

try {
  await run(ctx, "git", ["switch", "-c", branch]);
  await run(ctx, "git", ["apply", "--whitespace=nowarn", join(taskDir, "solution.patch")]);
  await run(ctx, "git", ["add", "-A"]);
  await run(ctx, "git", ["commit", "-q", "-m", title]);
  await run(ctx, "git", ["push", "-q", "-u", "origin", "HEAD"]);
  const url = await run(ctx, "gh", ["pr", "create", "--title", title, "--body", `Fixes #${issueNumber}`]);
  console.log(url.trim());
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
