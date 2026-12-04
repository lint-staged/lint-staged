import fs from 'node:fs/promises'
import path from 'node:path'

import makeConsoleMock from 'consolemock'
import { afterEach, describe, it, vi } from 'vitest'

import { writeFile as mockedWriteFile } from '../../lib/file.js'
import { GitWorkflow } from '../../lib/gitWorkflow.js'
import { normalizePath } from '../../lib/normalizePath.js'
import { getInitialState } from '../../lib/state.js'
import {
  ApplyEmptyCommitError,
  FailOnChangesError,
  GitError,
  HideUnstagedChangesError,
  RestoreMergeStatusError,
  RestoreUnstagedChangesError,
} from '../../lib/symbols.js'
import { withGitIntegration } from './__utils__/withGitIntegration.js'

vi.mock('../../lib/file.js', () => ({
  writeFile: vi.fn(() => Promise.resolve()),
}))

describe('gitWorkflow', () => {
  describe('prepare', () => {
    it(
      'should handle errors',
      withGitIntegration(async ({ cwd, expect }) => {
        const gitWorkflow = new GitWorkflow({
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })

        vi.doMock('tinyexec', () => Promise.reject({}))
        const ctx = getInitialState()
        // mock a simple failure
        gitWorkflow.getUnstagedFiles = () => ['foo']
        gitWorkflow.getHiddenFilepath = () => {
          throw new Error('test')
        }

        await gitWorkflow.prepare(ctx)

        expect(ctx.errors).toBeInstanceOf(Set)
        expect(ctx.errors.has(GitError)).toBe(true)
      })
    )

    it(
      'should handle errors when should backup',
      withGitIntegration(async ({ cwd, expect }) => {
        const gitWorkflow = new GitWorkflow({
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })

        vi.doMock('tinyexec', () => Promise.reject({}))
        const ctx = getInitialState()
        ctx.shouldBackup = true
        // mock a simple failure
        gitWorkflow.getUnstagedFiles = () => ['foo']
        gitWorkflow.getHiddenFilepath = () => {
          throw new Error('test')
        }

        await gitWorkflow.prepare(ctx)

        expect(ctx.errors).toBeInstanceOf(Set)
        expect(ctx.errors.has(GitError)).toBe(true)
      })
    )
  })

  describe('getUnstagedFiles', () => {
    it(
      'should return null when no unstaged changes',
      withGitIntegration(async ({ appendFile, cwd, execGit, expect }) => {
        const gitWorkflow = new GitWorkflow({
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })
        await appendFile('file with spaces.txt', 'staged content')
        await appendFile('file_without_spaces.txt', 'staged content')
        await execGit(['add', 'file with spaces.txt'])
        await execGit(['add', 'file_without_spaces.txt'])

        expect(await gitWorkflow.getUnstagedFiles({ onlyPartial: false })).toStrictEqual(null)
      })
    )

    it(
      'should return unquoted files',
      withGitIntegration(async ({ appendFile, cwd, execGit, expect }) => {
        const gitWorkflow = new GitWorkflow({
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })
        await appendFile('file with spaces.txt', 'staged content')
        await appendFile('file_without_spaces.txt', 'staged content')
        await execGit(['add', 'file with spaces.txt'])
        await execGit(['add', 'file_without_spaces.txt'])
        await appendFile('file with spaces.txt', 'not staged content')
        await appendFile('file_without_spaces.txt', 'not staged content')

        expect(await gitWorkflow.getUnstagedFiles({ onlyPartial: false })).toStrictEqual([
          'file with spaces.txt',
          'file_without_spaces.txt',
        ])
      })
    )

    it(
      'should return only partially changes files',
      withGitIntegration(async ({ appendFile, cwd, execGit, expect }) => {
        const gitWorkflow = new GitWorkflow({
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })
        await appendFile('file with spaces.txt', 'staged content')
        await appendFile('file_without_spaces.txt', 'staged content')
        await execGit(['add', 'file with spaces.txt'])
        await appendFile('file with spaces.txt', 'not staged content')
        await appendFile('file_without_spaces.txt', 'not staged content')

        expect(await gitWorkflow.getUnstagedFiles({ onlyPartial: true })).toStrictEqual([
          'file with spaces.txt',
        ])
      })
    )

    it(
      'should include to and from for renamed files',
      withGitIntegration(async ({ appendFile, cwd, execGit, expect }) => {
        const gitWorkflow = new GitWorkflow({
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })

        await appendFile('original.txt', 'test content')
        await execGit(['add', 'original.txt'])
        await execGit(['commit', '-m "Add original.txt"'])
        await appendFile('original.txt', 'additional content')
        await execGit(['mv', 'original.txt', 'renamed.txt'])

        expect(await gitWorkflow.getUnstagedFiles()).toStrictEqual([
          'renamed.txt\u0000original.txt',
        ])
      })
    )
  })

  describe('hidePartiallyStagedChanges', () => {
    it(
      'should handle errors',
      withGitIntegration(async ({ cwd, expect }) => {
        const gitWorkflow = new GitWorkflow({
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })

        const totallyRandom = `totally_random_file-${Date.now().toString()}`
        gitWorkflow.unstagedFiles = [totallyRandom]
        const ctx = getInitialState()

        await gitWorkflow.hidePartiallyStagedChanges(ctx)

        expect(ctx.errors).toBeInstanceOf(Set)
        expect(ctx.errors.has(HideUnstagedChangesError)).toBe(true)
        expect(ctx.errors.has(GitError)).toBe(true)
      })
    )

    it(
      'should checkout renamed file when hiding changes',
      withGitIntegration(async ({ appendFile, cwd, execGit, expect, readFile }) => {
        const logger = makeConsoleMock()

        const gitWorkflow = new GitWorkflow({
          logger,
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })

        const origContent = await readFile('README.md')
        await execGit(['mv', 'README.md', 'TEST.md'])
        await appendFile('TEST.md', 'added content')

        gitWorkflow.unstagedFiles = await gitWorkflow.getUnstagedFiles(true)
        const ctx = getInitialState()

        await gitWorkflow.hidePartiallyStagedChanges(ctx)

        expect(await readFile('TEST.md')).toStrictEqual(origContent)
      })
    )
  })

  describe('runTasks', () => {
    it(
      'should handle errors for staged files',
      withGitIntegration(async ({ cwd, expect }) => {
        const logger = makeConsoleMock()
        const gitWorkflow = new GitWorkflow({
          logger,
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })
        const error = new Error('test')
        const tasks = [
          {
            skip: () => {
              throw error
            },
          },
        ]

        await gitWorkflow.runTasks(getInitialState(), tasks, {
          abortController: new AbortController(),
          concurrent: true,
        })

        expect(logger.printHistory()).toMatch('Failed to run tasks for staged files')
      })
    )

    it(
      'should handle errors for changed files',
      withGitIntegration(async ({ cwd, expect }) => {
        const logger = makeConsoleMock()
        const gitWorkflow = new GitWorkflow({
          diff: 'HEAD..main',
          logger,
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })
        const error = new Error('test')
        const tasks = [
          {
            skip: () => {
              throw error
            },
          },
        ]

        await gitWorkflow.runTasks(getInitialState(), tasks, {
          abortController: new AbortController(),
          concurrent: true,
        })

        expect(logger.printHistory()).toMatch('Failed to run tasks for changed files')
      })
    )

    it(
      'should handle errors when calculating hash of unstaged changes',
      withGitIntegration(async ({ cwd, expect }) => {
        const logger = makeConsoleMock()
        const gitWorkflow = new GitWorkflow({
          logger,
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })
        gitWorkflow.execGit = vi.fn().mockRejectedValue(new Error('test'))
        const ctx = getInitialState({ failOnChanges: true })

        await gitWorkflow.runTasks(ctx, [], {
          abortController: new AbortController(),
          concurrent: true,
        })

        expect(ctx.errors.has(GitError)).toBe(true)
        expect(logger.printHistory()).toMatch('Failed to get diff of unstaged changes')
      })
    )

    it(
      'should handle done for changed files',
      withGitIntegration(async ({ cwd, expect }) => {
        const logger = makeConsoleMock()
        const gitWorkflow = new GitWorkflow({
          diff: 'HEAD..main',
          logger,
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })

        await gitWorkflow.runTasks(getInitialState(), [], {
          abortController: new AbortController(),
        })

        expect(logger.printHistory()).toMatch('Done running tasks for changed files')
      })
    )
  })

  describe('updateIndex', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    describe('unstaged type changes', () => {
      const typeChangedFile = 'a café.txt'

      for (const quotePath of [true, false]) {
        for (const { title, modifiedFile, failOnChanges } of [
          {
            title: 'stages edits to a file with an existing unstaged type change',
            modifiedFile: typeChangedFile,
            failOnChanges: false,
          },
          {
            title: 'stages edits to a file following an unstaged type change',
            modifiedFile: 'c.txt',
            failOnChanges: false,
          },
          {
            title: 'fails on edits to a file with an existing unstaged type change',
            modifiedFile: typeChangedFile,
            failOnChanges: true,
          },
          {
            title: 'ignores unchanged unstaged type changes',
            modifiedFile: undefined,
            failOnChanges: true,
          },
        ]) {
          it(
            `${title} (core.quotePath=${quotePath})`,
            withGitIntegration(async ({ cwd, execGit, expect, removeFile, writeFile }) => {
              await execGit(['config', 'core.quotePath', String(quotePath)])
              await fs.symlink('README.md', path.join(cwd, typeChangedFile))
              await writeFile('b.txt', 'original content\n')
              await writeFile('c.txt', 'original content\n')
              await execGit(['add', '--', typeChangedFile, 'b.txt', 'c.txt'])
              await execGit(['commit', '-m', 'commit symlink and regular files'])

              // The type change must exist before the task snapshot is captured.
              await removeFile(typeChangedFile)
              await writeFile(typeChangedFile, 'replacement content\n')

              // Keep the fail-on-changes case isolated to detect a missed addition block.
              const unstagedFiles = [typeChangedFile]
              if (!failOnChanges) {
                await writeFile('b.txt', 'unstaged content\n')
                await writeFile('c.txt', 'unstaged content\n')
                unstagedFiles.push('b.txt', 'c.txt')
              }

              const gitWorkflow = new GitWorkflow({
                allowEmpty: true,
                logger: makeConsoleMock(),
                topLevelDir: cwd,
                gitConfigDir: path.join(cwd, './.git'),
              })
              const ctx = getInitialState({ failOnChanges })

              await gitWorkflow.runTasks(ctx, [], {
                abortController: new AbortController(),
              })

              if (modifiedFile) {
                await writeFile(modifiedFile, 'task modification\n')
              }

              await gitWorkflow.updateIndex(ctx)

              expect(ctx.errors).toEqual(
                new Set(failOnChanges && modifiedFile ? [FailOnChangesError] : [])
              )

              for (const file of [typeChangedFile, 'b.txt', 'c.txt']) {
                const originalContent = file === typeChangedFile ? 'README.md' : 'original content'
                expect(await execGit(['show', `:${file}`])).toBe(
                  file === modifiedFile && !failOnChanges ? 'task modification' : originalContent
                )
              }

              const remainingFiles = unstagedFiles.filter(
                (file) => failOnChanges || file !== modifiedFile
              )
              expect(await execGit(['diff', '--name-only', '-z'])).toBe(
                remainingFiles.map((file) => `${file}\u0000`).join('')
              )
            })
          )
        }
      }
    })

    it(
      "should not override GIT_INDEX_FILE value when it's the default value",
      withGitIntegration(async ({ appendFile, cwd, execGit, expect }) => {
        const gitIndexFile = await execGit([
          'rev-parse',
          '--path-format=absolute',
          '--git-path',
          'index.lock',
        ])

        vi.stubEnv('GIT_INDEX_FILE', normalizePath(gitIndexFile))

        await appendFile('test.txt', 'staged content\n')
        await execGit(['add', 'test.txt'])
        await appendFile('test.txt', 'task modification\n')

        const gitWorkflow = new GitWorkflow({
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })
        const ctx = getInitialState()
        const execGitSpy = vi.spyOn(gitWorkflow, 'execGit')

        await gitWorkflow.updateIndex(ctx)

        expect(ctx.errors).toEqual(new Set())
        expect(await execGit(['show', ':test.txt'])).toBe('staged content\ntask modification')
        expect(execGitSpy).toHaveBeenCalledWith(
          ['add', '--pathspec-from-file=-', '--pathspec-file-nul'],
          {
            stdin: normalizePath(path.join(cwd, 'test.txt')) + '\0',
          }
        )
      })
    )

    it(
      'should stage only matched files in both indexes when using a non-default lockfile',
      withGitIntegration(async ({ appendFile, cwd, execGit, expect }) => {
        const gitIndexFile = await execGit([
          'rev-parse',
          '--path-format=absolute',
          '--git-path',
          'next-index-5207.lock',
        ])
        const defaultIndexLock = await execGit([
          'rev-parse',
          '--path-format=absolute',
          '--git-path',
          'index.lock',
        ])
        const activeIndex = { env: { GIT_INDEX_FILE: gitIndexFile } }
        const defaultIndex = { env: { GIT_INDEX_FILE: defaultIndexLock } }
        await execGit(['read-tree', 'HEAD'], activeIndex)
        await execGit(['read-tree', 'HEAD'], defaultIndex)
        vi.stubEnv('GIT_INDEX_FILE', normalizePath(gitIndexFile))

        await appendFile('test.txt', 'staged content\n')
        await execGit(['add', 'test.txt'])
        await appendFile('test.txt', 'task modification\n')
        await appendFile('README.md', 'unrelated task modification\n')

        const gitWorkflow = new GitWorkflow({
          matchedFiles: new Set([normalizePath(path.join(cwd, 'test.txt'))]),
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })
        const ctx = getInitialState()

        await gitWorkflow.updateIndex(ctx)

        expect(ctx.errors).toEqual(new Set())
        expect(await execGit(['show', ':test.txt'], activeIndex)).toBe(
          'staged content\ntask modification'
        )
        expect(await execGit(['show', ':README.md'], activeIndex)).toBe('# Test')

        expect(await execGit(['show', ':test.txt'], defaultIndex)).toBe(
          'staged content\ntask modification'
        )
        expect(await execGit(['show', ':README.md'], defaultIndex)).toBe('# Test')
      })
    )

    it(
      'should not stage changes from task when file is outside the commit pathspec',
      withGitIntegration(async ({ appendFile, cwd, execGit, expect }) => {
        const gitIndexFile = await execGit([
          'rev-parse',
          '--path-format=absolute',
          '--git-path',
          'next-index-5207.lock',
        ])
        vi.stubEnv('GIT_INDEX_FILE', normalizePath(gitIndexFile))
        await execGit(['read-tree', 'HEAD'])

        await appendFile('test.txt', 'staged content\n')
        await execGit(['add', 'test.txt'])
        await appendFile('README.md', 'unrelated task modification\n')

        const gitWorkflow = new GitWorkflow({
          matchedFiles: new Set([normalizePath(path.join(cwd, 'test.txt'))]),
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })
        const ctx = getInitialState()
        const execGitSpy = vi.spyOn(gitWorkflow, 'execGit')

        await gitWorkflow.updateIndex(ctx)

        expect(ctx.errors).toEqual(new Set())
        expect(execGitSpy.mock.calls.map(([args]) => args[0])).not.toContain('add')
        expect(await execGit(['diff', '--cached', '--name-only'])).toBe('test.txt')
      })
    )

    it(
      'should skip staging unchanged files when GIT_INDEX_FILE is unset',
      withGitIntegration(async ({ cwd, execGit, expect }) => {
        vi.stubEnv('GIT_INDEX_FILE', undefined)

        await execGit(['read-tree', 'HEAD'])

        const gitWorkflow = new GitWorkflow({
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })
        const ctx = getInitialState()
        const execGitSpy = vi.spyOn(gitWorkflow, 'execGit')

        await gitWorkflow.updateIndex(ctx)

        expect(ctx.errors).toEqual(new Set([ApplyEmptyCommitError]))
        expect(execGitSpy).toHaveBeenCalledTimes(2)
        expect(execGitSpy).not.toHaveBeenCalledWith(expect.arrayContaining(['add']))
        expect(execGitSpy).not.toHaveBeenCalledWith(expect.arrayContaining(['rev-parse']))
      })
    )

    it(
      'should skip staging unchanged files when GIT_INDEX_FILE is the default lockfile',
      withGitIntegration(async ({ cwd, execGit, expect }) => {
        const gitIndexFile = await execGit([
          'rev-parse',
          '--path-format=absolute',
          '--git-path',
          'index.lock',
        ])

        vi.stubEnv('GIT_INDEX_FILE', normalizePath(gitIndexFile))

        await execGit(['read-tree', 'HEAD'])

        const gitWorkflow = new GitWorkflow({
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })
        const ctx = getInitialState()
        const execGitSpy = vi.spyOn(gitWorkflow, 'execGit')

        await gitWorkflow.updateIndex(ctx)

        expect(ctx.errors).toEqual(new Set([ApplyEmptyCommitError]))
        expect(execGitSpy).toHaveBeenCalledTimes(2)
        expect(execGitSpy).not.toHaveBeenCalledWith(expect.arrayContaining(['add']))
        expect(execGitSpy).not.toHaveBeenCalledWith(expect.arrayContaining(['rev-parse']))
      })
    )

    it(
      'should skip staging unchanged files when GIT_INDEX_FILE is a non-default lockfile',
      withGitIntegration(async ({ cwd, execGit, expect }) => {
        const gitIndexFile = await execGit([
          'rev-parse',
          '--path-format=absolute',
          '--git-path',
          'next-index-5207.lock',
        ])

        vi.stubEnv('GIT_INDEX_FILE', normalizePath(gitIndexFile))

        await execGit(['read-tree', 'HEAD'])

        const gitWorkflow = new GitWorkflow({
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })
        const ctx = getInitialState()
        const execGitSpy = vi.spyOn(gitWorkflow, 'execGit')

        await gitWorkflow.updateIndex(ctx)

        expect(ctx.errors).toEqual(new Set([ApplyEmptyCommitError]))
        expect(execGitSpy).toHaveBeenCalledTimes(2)
        expect(execGitSpy).not.toHaveBeenCalledWith(expect.arrayContaining(['add']))
        expect(execGitSpy).not.toHaveBeenCalledWith(expect.arrayContaining(['rev-parse']))
      })
    )

    it(
      'should handle errors',
      withGitIntegration(async ({ cwd, expect }) => {
        const gitWorkflow = new GitWorkflow({
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })

        // bad diff to produce error
        gitWorkflow.diff = 'foobar'

        const ctx = getInitialState()

        await gitWorkflow.updateIndex(ctx)

        expect(ctx.errors.has(GitError)).toBe(true)
      })
    )
  })

  describe('restoreMergeStatus', () => {
    it(
      'should handle error when restoring merge state fails',
      withGitIntegration(async ({ cwd, expect }) => {
        const gitWorkflow = new GitWorkflow({
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })

        gitWorkflow.mergeHeadBuffer = true
        vi.mocked(mockedWriteFile).mockImplementation(() => Promise.reject('test'))
        const ctx = getInitialState()
        await expect(gitWorkflow.restoreMergeStatus(ctx)).rejects.toThrow()

        expect(ctx.errors).toBeInstanceOf(Set)
        expect(ctx.errors.has(GitError)).toBe(true)
        expect(ctx.errors.has(RestoreMergeStatusError)).toBe(true)
      })
    )
  })

  describe('restoreUntrackedFiles', () => {
    it(
      'should handle error when restoring fails',
      withGitIntegration(async ({ cwd, expect }) => {
        const gitWorkflow = new GitWorkflow({
          logger: makeConsoleMock(),
          topLevelDir: cwd,
          gitConfigDir: path.join(cwd, './.git'),
        })

        const ctx = getInitialState()

        await gitWorkflow.restoreUntrackedFiles(ctx)

        expect(ctx.errors.has(RestoreUnstagedChangesError)).toBe(true)
        expect(ctx.errors.has(GitError)).toBe(true)
      })
    )
  })
})
