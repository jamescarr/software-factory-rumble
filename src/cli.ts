#!/usr/bin/env bun
import { type Command, type Ctx, defaultCtx, Fail } from "./ctx.ts";
import { arenaArchiveCommand, arenaCreateCommand } from "./arena.ts";
import { doctorCommand } from "./contestant.ts";
import { daemonCommand } from "./daemon.ts";
import { feedCommand } from "./feed.ts";
import { gradeCommand } from "./grade.ts";
import { packValidateCommand } from "./pack.ts";
import { reportCommand } from "./report.ts";
import { runCommand } from "./run.ts";
import { watchCommand } from "./watch.ts";

const COMMANDS: Record<string, Command> = {
  "pack-validate": packValidateCommand,
  doctor: doctorCommand,
  "arena-create": arenaCreateCommand,
  "arena-archive": arenaArchiveCommand,
  feed: feedCommand,
  daemon: daemonCommand,
  watch: watchCommand,
  grade: gradeCommand,
  report: reportCommand,
  run: runCommand,
};

const USAGE = `usage: rumble <${Object.keys(COMMANDS).join("|")}> [--json] [args]`;

async function main(argv: string[], ctx: Ctx): Promise<number> {
  const [name, ...rest] = argv;
  const command = name === undefined ? undefined : COMMANDS[name];
  if (!command) {
    console.error(USAGE);
    return 2;
  }
  const json = rest.includes("--json");
  const args = rest.filter((a) => a !== "--json");
  try {
    const outcome = await command(args, ctx);
    if (json) console.log(JSON.stringify(outcome.json));
    else if (outcome.lines.length > 0) console.log(outcome.lines.join("\n"));
    return outcome.code;
  } catch (err) {
    const code = err instanceof Fail ? err.code : 1;
    const message = err instanceof Error ? err.message : String(err);
    if (json) console.log(JSON.stringify({ error: message, code }));
    else console.error(message);
    return code;
  }
}

process.exit(await main(process.argv.slice(2), defaultCtx()));
