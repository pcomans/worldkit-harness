@AGENTS.md

## Claude Code only

- Work in a worktree from `origin/main`; the checkout on `main` only fetches
  and fast-forwards.
- After a fork or a restart, list the running agents before resuming any:
  agents of the original session may still be running, and resuming them from
  the fork makes two writers in one worktree.
- A brief to a subagent repeats the machine rules (no `pkill` or `killall`,
  scratch in the scratch folder, heavy steps only under the machine lock:
  three at once at most): a subagent may not have read
  this file.
