# symphony

Upstream `openai/symphony` (Elixir implementation, GitHub Issues adapter) driving Codex app-server.

Setup: check out `openai/symphony`, build `elixir/bin/symphony` with `mise exec -- mix setup && mise exec -- mix build`, and set `SYMPHONY_HOME` to the checkout. `rumble daemon <run-id>` (or `rumble run`) renders `WORKFLOW.md` into the run's work directory and starts the daemon there.

Removing the `rumble` label is what ends Symphony's work on an issue: GitHub has only open and closed, and Symphony keeps dispatching an open issue that still carries every `required_labels` entry.

Status: not qualified until a smoke run opens a PR. If none appears within 45 minutes after two prompt or sandbox corrections, mark this adapter "not qualified" here with the observed failure and use `contestants/sortie/` (sortie-ai/sortie) as the Symphony-pattern entry.
