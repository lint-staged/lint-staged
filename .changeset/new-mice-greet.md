---
lint-staged: patch
---

_Lint-staged_ no longer tries to kill already-exited processes (and their subprocesses) on failure, only those that have not yet exited. On unix the process group is killed with the `SIGKILL` code, and on Windows `taskkill` command is used.
