# zeroshot

`@the-open-engine-company/zeroshot` (v17.8.0 when written). Install it and set `RUMBLE_ZEROSHOT_MODEL` to the Claude model it should use.

Each issue runs in a fresh clone of the arena as `zeroshot run --template software-change --pr --worktree`. `--pr` opens a PR whose body closes the issue and never merges; `--worktree` is required because `--pr` refuses to start on the default branch. Exit 0 is success, 1 failure. Two issues run at a time, each killed after 90 minutes.
