# claude-action

Baseline: the Claude Code GitHub Action, triggered by the `rumble` label, with a one-paragraph prompt.

Unverified until the first smoke run (`bun src/cli.ts run shopfront claude-action --tasks cart-zero-quantity --timeout 45`):

- an empty `anthropic_api_key` or `claude_code_oauth_token` input is ignored. Fallback: keep only the input whose secret is set.
- prompt mode can run `gh pr create`. Fallback: append a step that runs `gh pr create --fill --body "Fixes #N"` when the branch is not `main` and no PR exists for it.
- the arena setting that lets workflow tokens open PRs (`arena-create` sets it) is accepted.

PRs opened with `github.token` do not start the arena CI, so the report shows `CI: none` for them.
