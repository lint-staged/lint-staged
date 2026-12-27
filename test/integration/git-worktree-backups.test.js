import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, test } from 'vitest'

import { forkLintStagedBin } from '../e2e/__utils__/forkLintStagedBin.js'
import { withGitIntegration } from './__utils__/withGitIntegration.js'

const listBackups = ['for-each-ref', '--format=%(refname)', 'refs/lint-staged/']

describe('lint-staged', () => {
  test(
    'keeps backups separate between multiple worktrees when running concurrently',
    withGitIntegration(async ({ cwd, execGit, expect, gitCommit, readFile, writeFile }) => {
      const commitInWorktree = async (name, task) => {
        const dir = path.join(cwd, name)
        await execGit(['worktree', 'add', '--detach', dir, 'HEAD'])

        await writeFile('README.md', `staged ${name}\n`, dir)
        await execGit(['add', 'README.md'], { cwd: dir })
        await writeFile('README.md', `staged ${name}\nunstaged ${name}\n`, dir)
        await writeFile('draft.txt', `untracked ${name}\n`, dir)

        const config = { 'README.md': { title: `Run in ${name} worktree`, task } }
        await gitCommit({ lintStaged: { config, hideAll: true } }, dir)

        expect(await execGit(['show', 'HEAD:README.md'], { cwd: dir })).toBe(`staged ${name}`)
        expect(await readFile('README.md', dir)).toBe(`staged ${name}\nunstaged ${name}\n`)
        expect(await readFile('draft.txt', dir)).toBe(`untracked ${name}\n`)
      }

      // Stashes are shared by all worktrees
      await writeFile('README.md', 'before lint-staged\n')
      await execGit(['stash', 'push'])
      const originalStash = await execGit(['rev-parse', 'refs/stash'])
      let newStash

      await commitInWorktree('first', async () => {
        const firstBackup = await execGit(listBackups)

        // Run lint-staged again in another worktree, inside the task of the first run.
        // This makes sure lint-staged is run concurrently in the integration test repo.
        await commitInWorktree('second', async () => {
          const backups = (await execGit(listBackups)).split('\n')
          expect(backups).toHaveLength(2)
          expect(backups).toContain(firstBackup)
          expect(await execGit(['stash', 'list', '--format=%H'])).toBe(originalStash)

          // Create another stash in the main worktree before either run cleans up
          await writeFile('README.md', 'during lint-staged\n')
          await execGit(['stash', 'push'])
          newStash = await execGit(['rev-parse', 'refs/stash'])
        })

        expect(await execGit(listBackups)).toBe(firstBackup)
      })

      expect(await execGit(listBackups)).toBe('')
      expect(await execGit(['stash', 'list', '--format=%H'])).toBe(`${newStash}\n${originalStash}`)
    })
  )

  test(
    'allows restoring a backup in another worktree after an interrupted run',
    withGitIntegration(async ({ cwd, execGit, expect, readFile, writeFile }) => {
      // Exit from the task before lint-staged can restore the hidden changes
      await writeFile(
        '.lintstagedrc.mjs',
        `export default { 'README.md': { title: 'Exit', task: () => process.exit(23) } }`
      )

      await writeFile('README.md', 'staged\n')
      await execGit(['add', 'README.md'])
      await writeFile('README.md', 'staged\nunstaged\n')
      await writeFile('draft.txt', 'untracked\n')

      // Run lint-staged in a child process so process.exit() doesn't kill the Vitest worker
      await expect(forkLintStagedBin(['--hide-all'], { cwd })).rejects.toMatchObject({
        cause: { exitCode: 23 },
      })

      expect(await readFile('README.md')).toBe('staged\n')
      await expect(fs.stat(path.join(cwd, 'draft.txt'))).rejects.toMatchObject({ code: 'ENOENT' })

      // Restore the original index and working tree in a clean worktree
      const backup = await execGit(listBackups)
      const recovery = path.join(cwd, 'recovery')
      await execGit(['worktree', 'add', '--detach', recovery, 'HEAD'])
      await execGit(['stash', 'apply', '--index', backup], { cwd: recovery })

      expect(await execGit(['show', ':README.md'], { cwd: recovery })).toBe('staged')
      expect(await readFile('README.md', recovery)).toBe('staged\nunstaged\n')
      expect(await readFile('draft.txt', recovery)).toBe('untracked\n')
    })
  )
})
