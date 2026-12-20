---
lint-staged: patch
---

Improve task chunking on Windows by using 4,095 characters as the maximum command-line argument string length. The real value is 8,191 characters, but Node.js and `tinyexec` both do additional magic on Windows, like adding `.cmd` extensions and quoting file arguments withs spaces. _Lint-staged_ doesn't consider these so previously it was possible that chunked tasks became too long. Using half of the real length should prevent this from happening. This was already the behavior until [v17.2.0](https://github.com/lint-staged/lint-staged/releases/tag/v17.2.0), which re-implemented the chunking logic.

The maximum length can be manually adjusted: for example to disable it completelty use `--max-arg-length=Infinity`.
