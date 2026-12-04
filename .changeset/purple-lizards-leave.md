---
lint-staged: major
---

The automatic backups made by _lint-staged_ are now written as separate refs in `refs/lint-staged`, and are no longer visible in the Git stash list. Because of this, the `--no-stash` option has been renamed to `--no-backup` (and its inverse is `--backup`). In the Node.js API, this corresponds to `backup = true`.

Previously the backup stashes could be found by running `git stash list`, but now they should be listed by refs:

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
