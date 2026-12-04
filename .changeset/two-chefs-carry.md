---
lint-staged: minor
---

Improve performance by passing lists of files (e.g. when staging) to Git via `stdin`, instead of chunking and building multiple commands with parameters. This mostly affects Windows where the shell command maximum length is limited.
