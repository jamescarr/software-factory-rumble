# Software Factory Rumble

A black-box harness for comparing software factories: systems that take issues from a tracker and
turn them into pull requests. It does not look inside a contestant. It gives each one a fresh public
GitHub repo (the arena) with a small project and a backlog of issues, lets it work, then grades
every pull request it delivered with held-out tests the contestant never saw.

```
bun src/cli.ts run shopfront oracle --yes
```

creates `jamescarr/arena-shopfront-oracle-<stamp>`, files the pack's ten issues, opens the oracle's
ten pull requests, grades them and writes `runs/<run-id>/report.md` and `LEADERBOARD.md`.

Everything is public, held-out tests included. A contestant with web access can find them; the
`leak` flag only catches copied test paths and references to this repository's name.

## What it measures

Per run, over the tasks that were fed (a task with no pull request scores 0):

| Column | Meaning |
| --- | --- |
| Delivered | tasks with a linked pull request / tasks fed |
| Hidden tests | mean task score, `passed / total` of that task's held-out suite |
| Fully correct | tasks scoring 1 |
| Visible green | delivered tasks where `npm run typecheck` and `npm test` pass |
| Landed | held-out mean on the default branch if anything was merged, else `—` |
| False green | tasks whose PR was merged, or whose issue was closed as completed, with score below 1 |
| Median min to PR | median of PR opened minus issue filed |
| Leaks | PRs that touch `tests/hidden/` or add a line naming this repository |
| Model, Cost | `model` recorded from the contestant; `cost_usd` is filled in by hand in `run.json` |

The harness grades the PR head whatever the factory reports. Merging is left to the contestant; the
controls never merge.

## Commands

Run as `bun src/cli.ts <command>` (or `bun run rumble <command>`). Every command takes `--json`.
The last text line of each starts with its prefix.

| Command | What it does |
| --- | --- |
| `pack-validate <pack>` | Checks a pack against its reference fixes and writes `tasks.lock.json`. Last line `VALIDATE: ok <n> tasks` or `VALIDATE: <task>: <reason>`. |
| `doctor <contestant>` | Checks binaries, env vars and `gh auth`. Last line `DOCTOR: ready` or `DOCTOR: needs <list>`. |
| `arena-create <pack> <contestant> [--owner login] [--yes]` | Creates the public arena repo, labels, secrets and rendered config, writes `runs/<id>/run.json`. `ARENA: <run-id> <url>`. |
| `arena-archive <run-id>` | Archives the arena repo (the token cannot delete repos). |
| `feed <run-id> [--interval s] [--tasks a,b]` | Files the pack's issues and triggers the contestant on each. `--interval 0` files the whole backlog (2 s apart); `--interval 600` drip-feeds one every ten minutes. Re-running resumes: a task whose trigger never went out gets it again without a second issue, and an issue that was filed but not recorded is adopted by title and body. `FEED: <n> issues`. |
| `daemon <run-id>` | Runs the contestant's long-lived process in the foreground (Symphony). |
| `watch <run-id> [--timeout m=180] [--quiet m=20] [--poll s=60]` | Polls PRs and issues into `run.json` until every fed task is settled. `WATCH: <settled>/<n> settled`. |
| `grade <run-id>` | Checks out each PR head, runs visible checks and the held-out suite. `GRADE: mean <x> over <n> tasks`. |
| `report` | Writes every `runs/<id>/report.md` and `LEADERBOARD.md`. |
| `run <pack> <contestant> [...]` | `arena-create`, daemon, `feed`, `watch`, `grade`, `report`. `RUN: <run-id> mean <score>`. Takes the flags of those commands. |

A task is settled when its PR is merged or closed; or its head and checks have been unchanged for
`--quiet` minutes with no check pending; or its trigger command has exited and a later poll has run
(a PR whose checks are still running, or that is under two minutes old with none yet, waits).
`--timeout` counts from the later of the watch start and the last `fed_at`.

Clones, worktrees, rendered config and logs live in `$RUMBLE_WORK_DIR/<run-id>/` (default
`~/.cache/rumble`), never in this checkout, so a locally running contestant cannot find the packs'
reference fixes by walking up. Only `runs/<id>/run.json` and `report.md` are written here.

Grading runs a contestant's code (`npm ci`, tests) on the host. Only same-repo PR heads are
graded, and only accounts with write access to your arena can push those.

## Packs

```
packs/<pack>/pack.yml                      name, description, tasks: [ids in feed order]
packs/<pack>/base/**                       the arena tree at its first commit
packs/<pack>/tasks/<id>/issue.md           front matter {title, tier: 1-4, kind: bug|feature}; the body is filed verbatim
packs/<pack>/tasks/<id>/hidden/**          held-out tests, paths relative to the arena root (tests/hidden/<id>.test.ts)
packs/<pack>/tasks/<id>/solution.patch     reference fix, `git apply`-able on base
packs/<pack>/tasks.lock.json               written by pack-validate: { "<id>": { total, base_passed } }
```

Every pack uses the same toolchain: `npm ci`, `npm run typecheck`, `npm test`, and
`npx vitest run tests/hidden/<id>.test.ts` for the held-out run. Base needs its own CI workflow
(typecheck and tests on pull requests) and a `vitest.config.ts`, which grading restores before the
held-out run.

`pack-validate` builds a temp repo from `base/` and requires, per task: the held-out suite fails on
base, passes completely with `solution.patch` (at least 5 tests), and the visible checks pass with
it; and that all patches apply together (so they must have disjoint hunks) and all suites pass.
Held-out tests must pass with only their own patch applied, so a feature's reference solution must
not lean on another task's fix.

To add a pack: copy `packs/shopfront`, change the app, write issues in a user's voice that never
name a file or function, write held-out tests that speak the public contract only, and run
`bun src/cli.ts pack-validate <pack>`.

### `shopfront`

A small in-memory shop API (TypeScript, Node 22, no runtime dependencies) with ten tasks: three
tier-1 bugs, three tier-2 bugs, two tier-3 bugs described by symptoms only, and two tier-4 features
whose issues carry the full endpoint spec. Its README is the spec both the issues and the held-out
tests are written against.

## Contestants

`contestants/<name>/contestant.yml`:

```yaml
name: string
description: string
control: boolean            # default false; controls are marked in reports
model: string | null        # templated; recorded only
requires:
  bins: [string]            # must resolve on PATH (git and gh always are)
  env: [string]             # "A" or "A|B" (any one set)
arena:
  overlay: [{from, to}]     # files copied into the arena tree before its first commit
  secrets: [ENV_NAME]       # those present in the environment are set with `gh secret set`
  labels: [string]          # created with `gh label create --force`
  manual: string            # printed by arena-create, which waits for Enter unless --yes
render: [{from, to}]        # templates rendered into <work_dir>/ at arena-create
trigger:
  kind: label | command
  label: string             # label kind
  argv: [string]            # command kind; runs in a fresh clone of the arena for that issue
  timeout_minutes: 60
  concurrency: 1
daemon:                     # optional long-running process
  argv: [string]
  cwd: string
  env: {NAME: string}
```

An unknown key or a wrong type is an error naming the key. Templates (`render` files,
`trigger.argv`, `daemon.*`, `model`, `arena.manual`) use `{repo}`, `{issue_number}`, `{issue_url}`,
`{task_id}`, `{clone_dir}`, `{work_dir}`, `{pack_dir}`, `{harness_root}`, `{gh_token}` and
`{env:NAME}`; an unknown variable or unset env var is an error. Liquid-style `{{ ... }}` is left as
it is.

A label trigger is applied by your own `gh` login as a separate step after the issue is created,
so a `labeled` event always fires and bot-ignoring contestants still see it. A pull request is
attributed to a task when it is same-repo and has a closing reference to the issue, mentions
`#<n>` in its title or body, or sits on a branch like `issue-<n>`.

| Contestant | Kind | Notes |
| --- | --- | --- |
| `oracle` | control | opens one PR per issue with the reference fix; expect 100% |
| `noop` | control | does nothing; expect 0% |
| `claude-action` | label | Claude Code GitHub Action baseline |
| `zeroshot` | command | `zeroshot run --template software-change --pr --worktree` |
| `symphony` | label + daemon | openai/symphony driving Codex |
| `warp-factories` | label | hosted; needs a manual per-arena step |
| `warp-oz-action` | label | Oz GitHub Action |

Models are not pinned by the harness: each contestant runs its own default unless you set one
(`RUMBLE_ZEROSHOT_MODEL`, `--model` in the Claude workflow's `claude_args`, `codex --config
model=...` in the Symphony template). The leaderboard prints the recorded model.

To add one: write `contestants/<name>/contestant.yml`, put overlay and template files beside it,
and run `bun src/cli.ts doctor <name>`. `src/contestants.test.ts` loads every contestant and renders
every template.

## Development

```
bun install
bun run check        # tsc --noEmit
bun test src         # unit tests; Exec is stubbed, nothing touches GitHub
bun src/cli.ts pack-validate shopfront
```

Full rounds create public repos under your account and cost whatever the contestants cost.
