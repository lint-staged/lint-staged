import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'

import { dim, green } from './colors.js'
import { createDebug } from './debug.js'
import { execGit, GIT_GLOBAL_OPTIONS } from './execGit.js'
import * as figures from './figures.js'
import { ensureDir, readFile, removeDir, writeFile } from './file.js'
import { getDiffCommand } from './getDiffCommand.js'
import { chunkFilesForCommand } from './getSpawnedTasks.js'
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
    maxArgLength,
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
    this.maxArgLength = maxArgLength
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

  async createBackup(ctx) {
    const ref = `refs/lint-staged/${ctx.runId}`
    const message = `lint-staged automatic backup (${ctx.runId})`

    let hash = await this.execGit(['stash', 'create', message])

    /**
     * `git stash create` does not include untracked files. Manually construct
     * the third parent so that `git stash apply` can restore them.
     */
    if (ctx.shouldHideAll) {
      const files = parseGitZOutput(
        await this.execGit(['ls-files', '--others', '--exclude-standard', '-z'])
      ).filter((file) => !file.endsWith('/')) // leave nested repositories alone

      const dir = await mkdtemp(path.join(this.gitConfigDir, 'lint-staged-index-'))
      const env = {
        GIT_INDEX_FILE: normalizePath(path.relative(this.topLevelDir, path.join(dir, 'index'))),
      }

      const commit = (...args) => this.execGit(['commit-tree', ...args, '-m', message])

      try {
        if (files.length) {
          await this.execGit(['update-index', '--add', '-z', '--stdin'], {
            env,
            stdin: encodePathspecs(files),
          })
        }

        const untracked = await commit(await this.execGit(['write-tree'], { env }))

        /** With only untracked changes, `git stash create` returns no commit. */
        const base = hash ? `${hash}^1` : 'HEAD'
        const index = hash ? `${hash}^2` : await commit('HEAD:', '-p', base)

        hash = await commit(`${hash || 'HEAD'}:`, '-p', base, '-p', index, '-p', untracked)
      } finally {
        await removeDir(dir)
      }
    }

    if (!hash) {
      throw new Error('No changes to back up')
    }

    /** Pass an empty `<old-oid>` to avoid overwriting an existing backup. */
    await this.execGit(['update-ref', '--no-deref', ref, hash, ''])

    ctx.backupHash = hash
    ctx.backupRef = ref
  }

  /**
   * Create a diff of unstaged or partially staged files and create a backup if enabled.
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
        await this.createBackup(ctx)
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
          '--literal-pathspecs',
          'diff',
          ...GIT_DIFF_ARGS,
          '--output',
          ctx.unstagedPatch,
          '--',
          ...files,
        ])
      }

      this.logger.log(
        `${figures.done()} ${
          ctx.shouldBackup
            ? `Done backing up original state (${green(ctx.backupRef)})!`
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

  async hideUnstagedChanges(ctx) {
    const changes = ctx.shouldHidePartiallyStaged
      ? 'unstaged changes to partially staged files'
      : 'unstaged changes'

    this.logger.log(dim(`${figures.wip()} Hiding ${changes}…`))

    try {
      /**
       * Untracked files should be hidden; list them from the backup commit's
       * third parent and remove them with `git clean`.
       */
      if (ctx.shouldHideAll) {
        const untrackedFiles = await this.getUntrackedBackupFiles(ctx)

        const cleanArgs = ['--literal-pathspecs', 'clean', '-f', '--']
        const cleanCommands = await chunkFilesForCommand(
          ['git', ...GIT_GLOBAL_OPTIONS, ...cleanArgs].join(' '),
          untrackedFiles,
          this.maxArgLength
        )

        for (const { files } of cleanCommands) {
          await this.execGit([...cleanArgs, ...files])
        }
      }

      /** Hide unstaged changes by restoring tracked files from the index. */
      if (this.unstagedFiles) {
        const files = processRenames(this.unstagedFiles, false)

        await this.execGit(
          [
            '--literal-pathspecs',
            'restore',
            '--worktree',
            '--pathspec-from-file=-',
            '--pathspec-file-nul',
          ],
          { stdin: encodePathspecs(files) }
        )
      }

      this.logger.log(`${figures.done()} Done hiding ${changes}!`)
    } catch (error) {
      ctx.errors.add(GitError)
      ctx.errors.add(HideUnstagedChangesError)

      const errorMessage = `${figures.error()} Failed to hide ${changes}!`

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

        if (filesToAdd.length > 0) {
          if (ctx.shouldFailOnChanges) {
            ctx.errors.add(FailOnChangesError)
            this.logger.error(
              `${figures.error()} Tasks modified files and --fail-on-changes was used!`
            )

            return
          }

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

  async getUntrackedBackupFiles(ctx) {
    return parseGitZOutput(
      await this.execGit(['ls-tree', '-r', '--name-only', '-z', `${ctx.backupHash}^3`])
    )
  }

  async restoreUntrackedFiles(ctx) {
    this.logger.log(dim(`${figures.wip()} Restoring untracked files…`))

    try {
      const untrackedTree = `${ctx.backupHash}^3`
      const untrackedFiles = await this.getUntrackedBackupFiles(ctx)

      if (untrackedFiles.length > 0) {
        debugLog('Found untracked files: %s', untrackedFiles)

        await this.execGit(
          ['--literal-pathspecs', 'restore', '--source', untrackedTree, ...PATHSPEC_STDIN_ARGS],
          { stdin: encodePathspecs(untrackedFiles) }
        )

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
   * Delete backup after everything has run
   */
  async cleanup(ctx) {
    this.logger.log(dim(`${figures.wip()} Cleaning up temporary files…`))

    try {
      /** Fails if ref points to a different hash */
      await this.execGit(['update-ref', '--no-deref', '-d', ctx.backupRef, ctx.backupHash])

      ctx.backupRef = undefined
      ctx.backupHash = undefined

      this.logger.log(`${figures.done()} Done cleaning up temporary files!`)
    } catch (error) {
      /** The ref may have been replaced. Use the original commit hash for recovery  */
      ctx.backupRef = undefined
      ctx.errors.add(GitError)
      this.logger.error(`${figures.error()} Failed to clean up temporary files!`)
      debugLog(error)
    }
  }
}
