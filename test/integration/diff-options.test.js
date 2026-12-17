import makeConsoleMock from 'consolemock'
import { describe, test } from 'vitest'

import * as figures from '../../lib/figures.js'
import lintStaged from '../../lib/index.js'
import { oxfmtListDifferent } from './__fixtures__/configs.js'
import * as fileFixtures from './__fixtures__/files.js'
import { withGitIntegration } from './__utils__/withGitIntegration.js'

describe('lint-staged', () => {
  test(
    'supports overriding file list using --diff',
    withGitIntegration(async ({ appendFile, cwd, execGit, expect }) => {
      const console = makeConsoleMock()

      // Commit ugly file
      await appendFile('test.js', fileFixtures.uglyJS)
      await execGit(['add', 'test.js'])
      await execGit(['commit', '-m', 'ugly'], { cwd })

      const hashes = (await execGit(['log', '--format=format:%H'])).trim().split('\n')
      expect(hashes).toHaveLength(2)

      // Run lint-staged with `--diff` between the two commits.
      // Nothing is staged at this point, so don't rung `gitCommit`
      const passed = await lintStaged(
        {
          config: oxfmtListDifferent,
          cwd,
          diff: `${hashes[1]}...${hashes[0]}`,
          backup: false,
        },
        console
      )

      // Lint-staged failed because commit diff contains ugly file
      expect(passed).toEqual(false)

      expect(console.printHistory()).toMatch(`${figures.error()} oxfmt --list-different`)
    })
  )

  test(
    'supports overriding default --diff-filter',
    withGitIntegration(async ({ appendFile, cwd, execGit, expect }) => {
      const console = makeConsoleMock()

      // Stage ugly file
      await appendFile('test.js', fileFixtures.uglyJS)
      await execGit(['add', 'test.js'])

      // Run lint-staged with `--diff-filter=D` to include only deleted files.
      const passed = await lintStaged(
        {
          config: oxfmtListDifferent,
          cwd,
          diffFilter: 'D',
          backup: false,
        },
        console
      )

      // Lint-staged passed because no matching (deleted) files
      expect(passed).toEqual(true)

      expect(console.printHistory()).toMatch('could not find any staged files')
    })
  )

  test(
    'supports staged deleted files processed by linter',
    withGitIntegration(async ({ appendFile, cwd, execGit, expect }) => {
      const console = makeConsoleMock()

      // Stage and commit ugly file
      await appendFile('test.js', fileFixtures.uglyJS)
      await execGit(['add', 'test.js'])
      await execGit(['commit', '-m', 'test'])

      // Staged deleted file
      await execGit(['rm', 'test.js'])

      // Run lint-staged with `--diff-filter=D` to include only deleted files.
      const passed = await lintStaged(
        {
          config: [
            {
              include: '*.js',
              task: 'oxfmt --list-different --no-error-on-unmatched-pattern',
            },
          ],
          cwd,
          diffFilter: 'D',
        },
        console
      )

      expect(passed).toEqual(true)
      expect(console.printHistory()).not.toMatch('No files matching the pattern were found:')
    })
  )

  test(
    'supports staged deleted files restored by linter',
    withGitIntegration(async ({ appendFile, cwd, execGit, expect }) => {
      const console = makeConsoleMock()

      // Stage and commit ugly file
      await appendFile('test.js', fileFixtures.uglyJS)
      await execGit(['add', 'test.js'])
      await execGit(['commit', '-m', 'test'])

      // Staged deleted file
      await execGit(['rm', 'test.js'])

      // Run lint-staged with `--diff-filter=D` to include only deleted files.
      // Use git to restore deleted staged file and then prettify it
      const passed = await lintStaged(
        {
          config: [
            {
              include: '*.js',
              task: ['git reset --', 'git checkout --', 'oxfmt --write'],
            },
          ],
          cwd,
          diffFilter: 'D',
        },
        console
      )

      expect(passed).toEqual(false)
      expect(console.printHistory()).not.toMatch('No files matching the pattern were found:')
      expect(console.printHistory()).toMatch('lint-staged prevented an empty git commit.')
    })
  )

  test(
    'supports staged deleted files not processed by linter',
    withGitIntegration(async ({ appendFile, cwd, execGit, expect }) => {
      const console = makeConsoleMock()

      // Stage and commit file
      await appendFile('test.txt', 'text contents')
      await execGit(['add', 'test.txt'])
      await execGit(['commit', '-m', 'test'])

      // Staged deleted file not subject to linter processing
      await execGit(['rm', 'test.txt'])

      // Run lint-staged with `--diff-filter=D` to include only deleted files.
      const passed = await lintStaged(
        {
          config: [
            ...oxfmtListDifferent,
            {
              include: '*',
              /* despite empty array, this triggers processing of all files */
              task: () => [],
            },
          ],
          cwd,
          diffFilter: 'D',
        },
        console
      )

      expect(passed).toEqual(true)
      expect(console.printHistory()).toMatch('Running tasks for staged files…')
      expect(console.printHistory()).not.toMatch('fatal: pathspec')
      expect(console.printHistory()).not.toMatch('did not match any files')
    })
  )
})
