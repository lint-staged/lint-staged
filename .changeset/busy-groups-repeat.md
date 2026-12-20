---
lint-staged: patch
---

Restored the default maximum command-line string length to 4,095 characters on Windows. Since [v17.2.0](https://github.com/lint-staged/lint-staged/releases/tag/v17.2.0), commands could exceed the 8,191-character limit in `cmd.exe` even after chunking, because Node.js and `tinyexec` might make changes to the string, such as adding a `.cmd` extension or quoting file paths containing spaces.

Use `--max-arg-length` to override the default or `--max-arg-length=Infinity` to disable chunking entirely.
