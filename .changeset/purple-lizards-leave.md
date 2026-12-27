---
lint-staged: major
---

**_Lint-staged_ is now safer to run conccurently in multiple worktrees of the same Git repository.**

Previously, _lint-staged_ saved automatic backups to the Git stash list. Since stashes are are shared across all worktrees in a repo and accessed by an index number, it was possible _lint-staged_ dropped the wrong backup after running, if multiple instances of _lint-staged_ were running concurrently (like with LLM agents running in multiple worktrees).

Now, backups are stored in a ref `refs/lint-staged/<runId>` (for example `refs/lint-staged/3cdc0b4a`). The backups are no longer visible with `git stash list`, but are stash-compatible and can still be restored `git stash apply --index refs/lint-staged/<runId>`.

The `--no-stash` option has also been renamed to `--no-backup` (and its inverse is `--backup`). In the Node.js API, the `stash` option has similarly been renamed to `backup`. The previous options are still available for backwards compatibility, but will display a warning when used.

Use `git for-each-ref` to find backups left by interrupted runs.

```shell
git for-each-ref refs/lint-staged/
26666a16f48922e07c466e0ff96bae43b1827ba7 commit refs/lint-staged/3cdc0b4a
```

To restore changes from the backup on a clean worktree:

```shell
git reset --hard HEAD # warning: this might delete data
git stash apply --index refs/lint-staged/3cdc0b4a
```

If there are leftover backups, they can be removed with:

```shell
git update-ref -d refs/lint-staged/3cdc0b4a
```
