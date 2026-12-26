---
lint-staged: major
---

Improve support for running _lint-staged_ concurrently in multiple Git worktrees.

Previously, _lint-staged_ saved automatic backups to the Git stash list, which all worktrees in a repository share. If another process created or dropped a stash after _lint-staged_ looked up its backup's index, the index could change and _lint-staged_ could drop the wrong stash.

_Lint-staged_ now creates stash-compatible commits and saves each backup under a unique Git ref, `refs/lint-staged/<runId>`. Backups no longer appear in `git stash list`, but you can still restore them with `git stash apply --index <ref>`.

The `--no-stash` option has been renamed to `--no-backup` (and its inverse is `--backup`). In the Node.js API, the `stash` option has been renamed to `backup` and still defaults to `true`. The previous options are still available for backwards compatibility, but will display a warning when used.

Use `git for-each-ref` to find backups left by interrupted runs.

```shell
git for-each-ref refs/lint-staged/
26666a16f48922e07c466e0ff96bae43b1827ba7 commit refs/lint-staged/3cdc0b4a
```

To restore changes from the backup on a clean worktree:

```shell
git stash apply --index refs/lint-staged/3cdc0b4a
```

If there are leftover backups, they can be removed with:

```shell
git update-ref -d refs/lint-staged/3cdc0b4a
```
