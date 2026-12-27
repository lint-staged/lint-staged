import path from 'node:path'

import { createDebug } from './debug.js'
import { matchFiles } from './matchFiles.js'
import { normalizePath } from './normalizePath.js'

const debugLog = createDebug('lint-staged:generateTasks')

/**
 * Generates all task commands, and filelist
 *
 * @param {object} options
 * @param {Object} [options.config] - Task configuration
 * @param {Object} [options.cwd] - Current working directory
 * @param {import('./getStagedFiles.js').StagedFile[]} [options.files] - Staged filepaths
 * @param {boolean} [options.relative] - Whether filepaths to should be relative to cwd
 */
export const generateTasks = ({ config, cwd = process.cwd(), files, relative = false }) => {
  debugLog('Generating tasks')

  /** @type {StagedFile[]} */
  const relativeFiles = files.map((file) => ({
    filepath: normalizePath(path.relative(cwd, file.filepath)),
    status: file.status,
  }))

  const entries = Array.isArray(config)
    ? config
    : Object.entries(config).map(([include, task]) => ({ include, task }))

  return entries.map(({ include, exclude, task: commands }) => {
    const patterns = Array.isArray(include) ? include : [include]
    const pattern = patterns.join(', ')
    const isParentDirPattern = patterns.some((glob) => glob.startsWith('../'))

    // Only worry about children of the CWD unless an include pattern explicitly
    // specifies that it concerns a parent directory.
    const includedFiles = relativeFiles.filter((file) => {
      if (isParentDirPattern) return true
      return !file.filepath.startsWith('../') && !path.isAbsolute(file.filepath)
    })

    const fileList = matchFiles(includedFiles, include, cwd, exclude).map((file) => ({
      filepath: normalizePath(relative ? file.filepath : path.resolve(cwd, file.filepath)),
      status: file.status,
    }))

    const task = { pattern, commands, fileList }
    debugLog('Generated task: \n%O', task)

    return task
  })
}
