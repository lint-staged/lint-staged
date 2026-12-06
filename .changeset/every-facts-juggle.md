---
lint-staged: patch
---

Hiding unstaged changes to partially staged files no longer enforces `--unified=0` when creating the patch. This means Git will add the user's default number of surrounding lines (3) to the patch file as a context. This should improve restoring the changes when tasks add or remove lines.
