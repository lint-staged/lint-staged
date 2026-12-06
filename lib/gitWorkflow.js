import path from 'node:path'

import { dim } from './colors.js'
import { createDebug } from './debug.js'
import { execGit } from './execGit.js'
import * as figures from './figures.js'
import { ensureDir, readFile, removeDir, writeFile } from './file.js'
import { getDiffCommand } from './getDiffCommand.js'
import { normalizePath } from './normalizePath.js'
import { parseGitZOutput } from './parseGitZOutput.js'
import { runParallelTasks } from './runParallelTasks.js'
import {
  ApplyEmptyCommitError,
  FailOnChangesError,
  GitError,
  HideUnstagedChangesError,
  RestoreMergeStatusError,
  RestoreOriginalStateError,
  RestoreUnstagedChangesError,
  TaskError,
} from './symbols.js'

const debugLog = createDebug('lint-staged:GitWorkflow')

const MERGE_HEAD = 'MERGE_HEAD'
const MERGE_MODE = 'MERGE_MODE'
const MERGE_MSG = 'MERGE_MSG'

// In git status machine output, renames are presented as `to`NUL`from`
// When diffing, both need to be taken into account, but in some cases on the `to`.
// oxlint-disable-next-line no-control-regex
const RENAME = /\x00/

/**
 * From list of files, split renames and flatten into two files `to`NUL`from`.
 * @param {string[]} files
 * @param {Boolean} [includeRenameFrom=true] Whether or not to include the `from` renamed file, which is no longer on disk
 */
const processRenames = (files, includeRenameFrom = true) =>
  files.reduce((flattened, file) => {
    if (RENAME.test(file)) {
      const [to, from] = file.split(RENAME)
      if (includeRenameFrom) flattened.push(from)
      flattened.push(to)
    } else {
      flattened.push(file)
    }
    return flattened
  }, [])

const PATHSPEC_STDIN_ARGS = ['--pathspec-from-file=-', '--pathspec-file-nul']
const encodePathspecs = (files) => `${files.join('\0')}\0`

const PATCH_UNSTAGED = 'unstaged.patch'

const GIT_DIFF_ARGS = [
  '--binary', // support binary files
  '--no-color', // disable colors for consistent behaviour
  '--no-ext-diff', // disable external diff tools for consistent behaviour
  '--src-prefix=a/', // force prefix for consistent behaviour
  '--dst-prefix=b/', // force prefix for consistent behaviour
  '--patch', // output a patch that can be applied
  '--submodule=short', // always use the default short format for submodules
]
const GIT_APPLY_ARGS = ['-v', '--whitespace=nowarn', '--recount']

const DIFF_GIT_REGEXP = /^diff --git /m

/** Parse `git diff -z --raw --patch` output to map of filename --> diff */
const parseGitDiffRawWithPatch = (diff) => {
  if (!diff) return new Map()
  const [raw, patch] = diff.split('\u0000\u0000')
  const files = parseGitZOutput(raw).filter((_, index) => index % 2 === 1)
  const patches = patch.split(DIFF_GIT_REGEXP).slice(1)
  const filenames = files.values()
  const result = new Map()
  let previousHeader
  let filename

  for (const filePatch of patches) {
    const header = filePatch.slice(0, filePatch.indexOf('\n'))

    // With --no-renames, type changes produce consecutive blocks with identical headers.
    // Advance the raw filename only when starting a new header group.
    if (header !== previousHeader) {
      filename = filenames.next().value
      previousHeader = header
    }

    result.set(filename, (result.get(filename) ?? '') + filePatch)
  }

  return result
}

const QUOTES_REGEXP = /^"(.*)"$/

/**
 * The lines are wrapped in double quotes
 * @returns {string[]}
 */
const cleanGitStashOutput = (lines) => lines.map((line) => line.replace(QUOTES_REGEXP, '$1'))

// oxlint-disable-next-line no-control-regex
const GIT_STATUS_Z_REGEXP = /\x00(?=[ AMDRCU?!]{2} |$)/

export class GitWorkflow {
  /**
   * @param {Object} opts
   */
  constructor({
    allowEmpty,
    diff,
    diffFilter,
    failOnChanges,
    gitConfigDir,
    logger,
    matchedFiles,
    topLevelDir,
  }) {
    this.execGit = (args, options = {}) => execGit(args, { ...options, cwd: topLevelDir })
    this.allowEmpty = allowEmpty
    this.diff = diff
    this.diffFilter = diffFilter
    this.gitConfigDir = gitConfigDir
    this.failOnChanges = !!failOnChanges
    this.logger = logger
    /** @type {Set<string>} */
    this.matchedFiles = matchedFiles
    this.topLevelDir = topLevelDir

    /**
     * These three files hold state about an ongoing git merge
     * Resolve paths during constructor
     */
    this.mergeHeadFilename = path.resolve(gitConfigDir, MERGE_HEAD)
    this.mergeModeFilename = path.resolve(gitConfigDir, MERGE_MODE)
    this.mergeMsgFilename = path.resolve(gitConfigDir, MERGE_MSG)
  }

  /**
   * Save meta information about ongoing git merge
   */
  async backupMergeStatus() {
    debugLog('Backing up merge state...')
    await Promise.all([
      readFile(this.mergeHeadFilename).then((buffer) => (this.mergeHeadBuffer = buffer)),
      readFile(this.mergeModeFilename).then((buffer) => (this.mergeModeBuffer = buffer)),
      readFile(this.mergeMsgFilename).then((buffer) => (this.mergeMsgBuffer = buffer)),
    ])
    debugLog('Done backing up merge state!')
  }

  /**
   * Restore meta information about ongoing git merge
   */
  async restoreMergeStatus(ctx) {
    debugLog('Restoring merge state...')
    try {
      await Promise.all([
        this.mergeHeadBuffer && writeFile(this.mergeHeadFilename, this.mergeHeadBuffer),
        this.mergeModeBuffer && writeFile(this.mergeModeFilename, this.mergeModeBuffer),
        this.mergeMsgBuffer && writeFile(this.mergeMsgFilename, this.mergeMsgBuffer),
      ])
      debugLog('Done restoring merge state!')
    } catch (error) {
      ctx.errors.add(GitError)
      ctx.errors.add(RestoreMergeStatusError)

      debugLog('Failed restoring merge state with error:')
      debugLog(error)

      throw error
    }
  }

  /**
   * Get a list of all files with both staged and unstaged modifications.
   * Renames have special treatment, since the single status line includes
   * both the "from" and "to" filenames, where "from" is no longer on disk.
   */
  async getUnstagedFiles({ onlyPartial = false } = {}) {
    debugLog('Getting partially staged files...')
    const status = await this.execGit(['status', '-z', '--untracked-files=no'])
    /**
     * See https://git-scm.com/docs/git-status#_short_format
     * Entries returned in machine format are separated by a NUL character.
     * The first letter of each entry represents current index status,
     * and second the working tree. Index and working tree status codes are
     * separated from the file name by a space. If an entry includes a
     * renamed file, the file names are separated by a NUL character
     * (e.g. `to`\0`from`)
     */
    const unstagedFiles = status
      .split(GIT_STATUS_Z_REGEXP)
      .filter((line) => {
        const [index, workingTree] = line
        const updatedInIndex = index !== ' '
        const updatedInWorkingTree = workingTree !== ' '

        if (onlyPartial) {
          return updatedInIndex && updatedInWorkingTree
        }

        return updatedInWorkingTree
      })
      .map((line) => line.slice(3)) // Remove first three letters (index, workingTree, and a whitespace)
      .filter(Boolean) // Filter empty strings
    debugLog(`Found ${onlyPartial ? 'partially staged' : 'unstaged'} files:`, unstagedFiles)
    return unstagedFiles.length ? unstagedFiles : null
  }

  /** Print stash list with commit hash and subject */
  async listStashes() {
    return await this.execGit(['stash', 'list', '--format="%H %s"', '-z'])
      .then(parseGitZOutput)
      .then(cleanGitStashOutput)
  }

  /**
   * Create a diff of unstaged or partially staged files and backup stash if enabled.
   */
  async prepare(ctx) {
    this.logger.log(
      dim(
        `${figures.wip()} ${ctx.shouldBackup ? 'Backing up original state…' : 'Preparing lint-staged…'}`
      )
    )

    try {
      this.hiddenPath = path.join(this.gitConfigDir, `./lint-staged/${ctx.runId}`)

      if (ctx.shouldBackup) {
        // When backup is enabled, the revert will clear ongoing merge status.
        await this.backupMergeStatus()
      }

      if (ctx.shouldHideUnstaged || ctx.shouldHideAll) {
        this.unstagedFiles = await this.getUnstagedFiles({ onlyPartial: false })
        ctx.hasFilesToHide = !!this.unstagedFiles
      } else if (ctx.shouldHidePartiallyStaged) {
        this.unstagedFiles = await this.getUnstagedFiles({ onlyPartial: true })
        ctx.hasFilesToHide = !!this.unstagedFiles
      }

      if (this.unstagedFiles) {
        await ensureDir(this.hiddenPath)
        ctx.unstagedPatch = path.join(this.hiddenPath, PATCH_UNSTAGED)
        const files = processRenames(this.unstagedFiles)
        await this.execGit([
          'diff',
          ...GIT_DIFF_ARGS,
          '--output',
          ctx.unstagedPatch,
          '--',
          ...files,
        ])
      }

      if (ctx.shouldBackup) {
        const stashMessage = `lint-staged automatic backup (${ctx.runId})`

        if (ctx.shouldHideUnstaged || ctx.shouldHideAll) {
          const args = ['stash', 'push', '--keep-index', '--message', stashMessage]
          if (ctx.shouldHideAll) args.push('--include-untracked')
          /** Save stash of all changes, clearing the working tree but keeping staged files as-is */
          await this.execGit(args)
          const stashes = await this.listStashes()

          /** The stash line starts with the commit hash, so we split from space and choose the first part */
          ctx.backupHash = stashes.find((line) => line.includes(ctx.runId))?.split(' ')[0]

          await this.restoreMergeStatus(ctx)
        } else {
          ctx.backupHash = await this.execGit(['stash', 'create'])

          /** Save stash of all changes, keeping all files as-is */
          await this.execGit([
            'stash',
            'store',
            '--quiet',
            '--message',
            stashMessage,
            ctx.backupHash,
          ])
        }

        debugLog('Created backup stash with commit hash %s', ctx.backupHash)
      }

      this.logger.log(
        `${figures.done()} ${
          ctx.shouldBackup
            ? `Done backing up original state (${await this.execGit(['rev-parse', '--short', ctx.backupHash])})!`
            : 'Done preparing lint-staged!'
        }`
      )
    } catch (error) {
      ctx.errors.add(GitError)

      const errorMessage = ctx.shouldBackup
        ? 'Failed to back up original state!'
        : 'Failed to prepare lint-staged!'

      this.logger.error(`${figures.error()} ${errorMessage}`)
      debugLog(error)
    }
  }

  async hidePartiallyStagedChanges(ctx) {
    this.logger.log(dim(`${figures.wip()} Hiding unstaged changes to partially staged files…`))

    try {
      const files = processRenames(this.unstagedFiles, false)
      await this.execGit(['restore', '--worktree', ...PATHSPEC_STDIN_ARGS], {
        stdin: encodePathspecs(files),
      })
      this.logger.log(`${figures.done()} Done hiding unstaged changes to partially staged files!`)
    } catch (error) {
      /**
       * `git checkout --force` doesn't throw errors, so it shouldn't be possible to get here.
       */
      ctx.errors.add(GitError)
      ctx.errors.add(HideUnstagedChangesError)

      const errorMessage = `${figures.error()} Failed to hude unstaged changes to partially staged files!`

      this.logger.error(errorMessage)
      debugLog(error)
    }
  }

  async runTasks(ctx, tasks, { abortController, concurrent }) {
    this.logger.log(
      dim(`${figures.wip()} Running tasks for ${this.diff ? 'changed' : 'staged'} files…`)
    )

    try {
      ctx.unstagedDiff = await this.execGit(
        ['diff', ...GIT_DIFF_ARGS, '--raw', '-z', '--no-renames', '--no-textconv'],
        { trim: false }
      )
    } catch (error) {
      ctx.errors.add(GitError)
      this.logger.error('Failed to get diff of unstaged changes!')
      debugLog(error)
      return
    }

    const failureMessage = `${figures.error()} Failed to run tasks for ${this.diff ? 'changed' : 'staged'} files!`

    try {
      await runParallelTasks(ctx, tasks, { abortController, concurrent, logger: this.logger })

      this.logger.log(
        ctx.errors.has(TaskError)
          ? failureMessage
          : `${figures.done()} Done running tasks for ${this.diff ? 'changed' : 'staged'} files!`
      )
    } catch (error) {
      ctx.errors.add(TaskError)
      this.logger.error(failureMessage)
      debugLog(error)
    }
  }

  /** Update Git index again for the originally staged files to stage task modifications. */
  async updateIndex(ctx) {
    this.logger.log(dim(`${figures.wip()} Staging changes from tasks…`))

    try {
      const diff = await this.execGit(
        ['diff', ...GIT_DIFF_ARGS, '--raw', '-z', '--no-renames', '--no-textconv'],
        { trim: false }
      )

      const before = parseGitDiffRawWithPatch(ctx.unstagedDiff)
      const after = parseGitDiffRawWithPatch(diff)

      /** @type {Set<string>} */
      const addableFiles = new Set()
      for (const file of new Set([...before.keys(), ...after.keys()])) {
        if (before.get(file) !== after.get(file)) {
          addableFiles.add(normalizePath(path.resolve(this.topLevelDir, file)))
        }
      }

      if (addableFiles.size > 0) {
        // This looks confusing but the intent is to only normalize truthy values
        const activeIndexFile = process.env.GIT_INDEX_FILE
          ? normalizePath(process.env.GIT_INDEX_FILE)
          : process.env.GIT_INDEX_FILE

        const defaultIndexLock = activeIndexFile?.endsWith('.lock')
          ? normalizePath(
              await this.execGit([
                'rev-parse',
                '--path-format=absolute',
                '--git-path',
                'index.lock',
              ])
            )
          : undefined

        const filesToAdd =
          defaultIndexLock && activeIndexFile !== defaultIndexLock
            ? [...addableFiles].filter((file) => this.matchedFiles.has(file))
            : [...addableFiles]

        if (ctx.shouldFailOnChanges && filesToAdd.length > 0) {
          ctx.errors.add(FailOnChangesError)
          this.logger.error(
            `${figures.error()} Tasks modified files and --fail-on-changes was used!`
          )
          return
        }

        if (filesToAdd.length > 0) {
          const args = ['add', ...PATHSPEC_STDIN_ARGS]
          const stdin = encodePathspecs(filesToAdd)

          debugLog('Updating active Git index: %s', activeIndexFile)
          await this.execGit(args, { stdin })
          debugLog('Done updating Git index: %s', activeIndexFile)

          /**
           * If the active index file is a non-default lockfile, we are committing with a pathspec
           * without having explicitly run `git add`. In this case we need to also update the
           * default index, otherwise there will be leftover diff after committing
           */
          if (defaultIndexLock && activeIndexFile !== defaultIndexLock) {
            debugLog('Updating default Git index again: %s', defaultIndexLock)
            await this.execGit(args, {
              stdin,
              env: {
                GIT_INDEX_FILE: defaultIndexLock,
              },
            })
            debugLog('Done updating default Git index lock: %s', defaultIndexLock)
          }
        }
      }

      if (!this.allowEmpty) {
        const stagedFilesAfterAdd = parseGitZOutput(
          await this.execGit([...getDiffCommand(this.diff, this.diffFilter), '--name-only', '-z'])
        )

        if (stagedFilesAfterAdd.length === 0) {
          // Tasks reverted all staged changes and the commit would be empty
          // Stop commit unless `--allow-empty` was used
          ctx.errors.add(ApplyEmptyCommitError)
          this.logger.error(`${figures.error()} Prevented an empty git commit!`)
          return
        }
      }

      this.logger.log(`${figures.done()} Done staging changes from tasks!`)
    } catch (error) {
      ctx.errors.add(GitError)

      this.logger.log(`${figures.error()} Failed to stage changes from tasks!`)
      debugLog(error)
    }
  }

  /**
   * Restore unstaged changes to partially changed files. If it at first fails,
   * this is probably because of conflicts between new task modifications.
   * 3-way merge usually fixes this, and in case it doesn't we should just give up and throw.
   */
  async restoreUnstagedChanges(ctx) {
    this.logger.log(dim(`${figures.wip()} Restoring unstaged changes…`))

    const unstagedPatch = path.join(this.hiddenPath, PATCH_UNSTAGED)

    try {
      await this.execGit(['apply', ...GIT_APPLY_ARGS, unstagedPatch])
      await removeDir(this.hiddenPath)
      ctx.unstagedPatch = null
    } catch (applyError) {
      debugLog('Error while restoring changes:')
      debugLog(applyError)
      debugLog('Retrying with 3-way merge')
      // Retry with a 3-way merge if normal apply fails
      try {
        /**
         * The `git apply --3way` implies `--index`, meaning the patch's changes are also
         * staged. Record the index state before applying so changes can be restored.
         *
         * @see {@https://git-scm.com/docs/git-apply#Documentation/git-apply.txt---3way}
         */
        const postTaskTree = await this.execGit(['write-tree'])

        await this.execGit(['apply', ...GIT_APPLY_ARGS, '--3way', unstagedPatch])

        const stagedPaths = await this.execGit(
          ['diff', '--cached', '--name-only', '--no-renames', '-z', postTaskTree, '--'],
          { trim: false }
        )
        if (stagedPaths) {
          await this.execGit(
            [
              '--literal-pathspecs',
              'restore',
              '--staged',
              `--source=${postTaskTree}`,
              ...PATHSPEC_STDIN_ARGS,
            ],
            { stdin: stagedPaths }
          )
        }

        await removeDir(this.hiddenPath)
        ctx.unstagedPatch = null
      } catch (threeWayApplyError) {
        ctx.errors.add(GitError)
        ctx.errors.add(RestoreUnstagedChangesError)

        this.logger.error(`${figures.error()} Failed to restore unstaged changes!`)
        debugLog(threeWayApplyError)
      }
    }
  }

  async restoreUntrackedFiles(ctx) {
    this.logger.log(dim(`${figures.wip()} Restoring untracked files…`))

    try {
      const untrackedTree = `${ctx.backupHash}^3`
      const untrackedFiles = await this.execGit([
        'ls-tree',
        '-r',
        '--name-only',
        '-z',
        untrackedTree,
      ]).then(parseGitZOutput)

      if (untrackedFiles.length) {
        debugLog('Found untracked files: %s', untrackedFiles)
        await this.execGit(['restore', '--source', untrackedTree, ...PATHSPEC_STDIN_ARGS], {
          stdin: encodePathspecs(untrackedFiles.map(normalizePath)),
        })

        this.logger.log(`${figures.done()} ${'Done restoring untracked files!'}`)
      } else {
        this.logger.log(`${figures.cancelled()} ${dim('No untracked files to restore!')}`)
      }
    } catch (restoreUntrackedFilesError) {
      ctx.errors.add(GitError)
      ctx.errors.add(RestoreUnstagedChangesError)

      this.logger.error(`${figures.error()} ${'Failed to restore untracked files!'}`)
      debugLog(restoreUntrackedFilesError)
    }
  }

  /**
   * Restore original HEAD state in case of errors
   */
  async restoreOriginalState(ctx) {
    this.logger.log(dim(`${figures.wip()} Reverting to original state because of errors…`))

    try {
      debugLog('Restoring original state...')
      await this.execGit(['reset', '--hard', 'HEAD'])
      await this.execGit(['stash', 'apply', '--quiet', '--index', ctx.backupHash])
      await this.restoreMergeStatus(ctx)
      await removeDir(this.hiddenPath)
      ctx.unstagedPatch = null
      this.logger.log(`${figures.done()} Done reverting to original state!`)
    } catch (error) {
      ctx.errors.add(GitError)
      ctx.errors.add(RestoreOriginalStateError)

      this.logger.error(`${figures.error()} Failed to revert to original state!`)
      debugLog(error)
    }
  }

  /**
   * Drop the created stashes after everything has run
   */
  async cleanup(ctx) {
    this.logger.log(dim(`${figures.wip()} Cleaning up temporary files…`))

    try {
      const stashes = await this.listStashes()
      const index = stashes.findIndex((line) => line.startsWith(ctx.backupHash))

      if (index > -1) {
        await this.execGit(['stash', 'drop', '--quiet', String(index)])
        this.logger.log(`${figures.done()} Done cleaning up temporary files!`)
      } else {
        this.logger.error(`${figures.error()} lint-staged automatic backup is missing!`)
      }
    } catch (error) {
      ctx.errors.add(GitError)
      this.logger.error(`${figures.error()} Failed to clean up temporary files!`)
      debugLog(error)
    }
  }
}
