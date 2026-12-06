---
lint-staged: patch
---

When _lint-staged_ fails to restore unstaged changes to partially changed files and retries it with `git apply --3way`, the unstaged changes are no longer staged and added to the commit. This happened because `--3way` implies `--index`. Now the index state is restored to the expected version after successfully applying the unstaged patch with `--3way`.
