import { describe, test } from 'vitest'

import * as figures from '../../lib/figures.js'
import * as fileFixtures from './__fixtures__/files.js'
import { addConfigFileSerializer } from './__utils__/addConfigFileSerializer.js'
import { withGitIntegration } from './__utils__/withGitIntegration.js'

describe('lint-staged --continue-on-error', () => {
  addConfigFileSerializer()

  test(
    'fails to commit but shows all errors when --continue-on-error is used',
    withGitIntegration(async ({ execGit, expect, gitCommit, readFile, writeFile }) => {
      // Create a config with multiple linters where some will fail
      await writeFile(
        '.lintstagedrc.json',
        JSON.stringify([
          {
            include: '*.js',
            task: [
              'oxfmt --list-different', // This will fail on ugly files
              'echo "Running second command"', // This should still run with --continue-on-error
            ],
          },
          {
            include: '*.md',
            task: 'echo "Processing markdown"',
          }, // This should also run
        ])
      )

      // Stage files that will cause oxfmt to fail
      await writeFile('test.js', fileFixtures.uglyJS)
      await execGit(['add', 'test.js'])

      await writeFile('README.md', '# Test')
      await execGit(['add', 'README.md'])

      const status = await execGit(['status'])

      try {
        // Run lint-staged with --continue-on-error
        // It should still fail overall, but run all commands
        await gitCommit({ lintStaged: { continueOnError: true } })
        throw 'Lint-staged succeeded'
      } catch (error) {
        expect(error.toString()).toMatch('Reverting to original state because of errors')
        expect(error.toString()).toMatch(`${figures.error()} oxfmt --list-different`)
        expect(error.toString()).toMatch(`${figures.done()} echo "Running second command"`)
        expect(error.toString()).toMatch(`${figures.done()} echo "Processing markdown"`)
      }

      // Repo should be returned to original state
      expect(await execGit(['rev-list', '--count', 'HEAD'])).toEqual('1')
      expect(await execGit(['log', '-1', '--pretty=%B'])).toMatch('initial commit')
      expect(await execGit(['status'])).toEqual(status)
      expect(await readFile('test.js')).toEqual(fileFixtures.uglyJS)
    })
  )

  test(
    'commits successfully when all linters pass with --continue-on-error',
    withGitIntegration(async ({ execGit, expect, gitCommit, readFile, writeFile }) => {
      await writeFile(
        '.lintstagedrc.json',
        JSON.stringify([
          {
            include: '*.js',
            task: ['oxfmt --list-different', 'echo "Running second command"'],
          },
          {
            include: '*.md',
            task: 'echo "Processing markdown"',
          },
        ])
      )

      // Stage files that won't cause any linter to fail
      await writeFile('test.js', fileFixtures.prettyJS)
      await execGit(['add', 'test.js'])

      await writeFile('README.md', '# Test')
      await execGit(['add', 'README.md'])

      // Run lint-staged with --continue-on-error - should succeed
      const result = await gitCommit({ lintStaged: { continueOnError: true } })

      expect(result).toMatch(`${figures.done()} oxfmt --list-different`)
      expect(result).toMatch(`${figures.done()} echo "Running second command"`)
      expect(result).toMatch(`${figures.done()} echo "Processing markdown"`)

      // A new commit should be created
      expect(await execGit(['rev-list', '--count', 'HEAD'])).toEqual('2')
      expect(await execGit(['log', '-1', '--pretty=%B'])).toMatch('test')
      expect(await readFile('test.js')).toEqual(fileFixtures.prettyJS)
    })
  )

  test(
    'stops on first error without --continue-on-error (default behavior)',
    withGitIntegration(async ({ execGit, expect, gitCommit, readFile, writeFile }) => {
      await writeFile(
        '.lintstagedrc.json',
        JSON.stringify([
          {
            include: '*.js',
            task: [
              'oxfmt --list-different', // This will fail
              'echo "This should not run"', // This should NOT run without --continue-on-error
            ],
          },
        ])
      )

      // Stage files that will cause oxfmt to fail
      await writeFile('test.js', fileFixtures.uglyJS)
      await execGit(['add', 'test.js'])

      await writeFile('README.md', '# Test')
      await execGit(['add', 'README.md'])

      const status = await execGit(['status'])

      try {
        // Run lint-staged without --continue-on-error (default behavior)
        await gitCommit({ lintStaged: { continueOnError: false } })
        throw 'Lint-staged succeeded'
      } catch (error) {
        expect(error.toString()).toMatch('Reverting to original state because of errors')
        expect(error.toString()).toMatch(`${figures.error()} oxfmt --list-different`)
        expect(error.toString()).toMatch(`${figures.cancelled()} echo "This should not run"`)
      }

      // Repo should be returned to original state
      expect(await execGit(['rev-list', '--count', 'HEAD'])).toEqual('1')
      expect(await execGit(['log', '-1', '--pretty=%B'])).toMatch('initial commit')
      expect(await execGit(['status'])).toEqual(status)
      expect(await readFile('test.js')).toEqual(fileFixtures.uglyJS)
    })
  )
})
