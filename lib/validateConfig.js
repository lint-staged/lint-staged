/** @typedef {import('./index').Logger} Logger */

import { createDebug } from './debug.js'
import { configurationError, failedToParseConfig } from './messages.js'
import { ConfigEmptyError, ConfigFormatError } from './symbols.js'
import { validateBraces } from './validateBraces.js'

const debugLog = createDebug('lint-staged:validateConfig')

const isGlob = (pattern) => typeof pattern === 'string' && pattern.length > 0

/**
 * @param {string | string[]} value
 * @returns {string[]}
 */
const toArray = (value) => (typeof value === 'string' ? [value] : value)

/**
 * Validate commands are sequential:
 * - a single string/task
 * - an array of strings/tasks, running sequentially, with at most one level of nested arrays
 *   for running inner strings/tasks in parallel
 */
export const isSequentialTasks = (commands, depth = 0, allowFunctions = true) => {
  if (Array.isArray(commands)) {
    return (
      depth < 2 &&
      commands.every((command) => isSequentialTasks(command, depth + 1, allowFunctions))
    )
  }

  return typeof commands === 'string' || (allowFunctions && typeof commands === 'function')
}

export const validateConfigLogic = (config, configPath, logger) => {
  debugLog('Validating config from `%s`...', configPath)

  if (!config || (typeof config !== 'object' && typeof config !== 'function')) {
    throw ConfigFormatError
  }

  /**
   * Function configurations receive all staged files as their argument.
   * They are not further validated here to make sure the function gets
   * evaluated only once.
   *
   * @see getSpawnedTasks
   */
  if (typeof config === 'function') {
    return { '*': config }
  }

  const entries = Array.isArray(config) ? config : Object.entries(config)
  if (entries.length === 0) {
    throw ConfigEmptyError
  }

  const errors = []

  const validateTask = (pattern, task) => {
    if (Array.isArray(task)) {
      if (!isSequentialTasks(task)) {
        errors.push(
          configurationError(
            pattern,
            'Should be an array of strings or functions, or single-level nested array or strings of functions.',
            task
          )
        )
      }
    } else if (task && typeof task === 'object') {
      /** Invalid function task */
      if (typeof task.title !== 'string' || typeof task.task !== 'function') {
        errors.push(
          configurationError(
            pattern,
            'Function task should contain `title` and `task` fields, where `title` should be a string and `task` should be a function.',
            task
          )
        )
      }
    } else if (typeof task !== 'string' && typeof task !== 'function') {
      /** Singular invalid value */
      errors.push(
        configurationError(
          pattern,
          'Should be a string, a function, an object or an array of strings and functions.',
          task
        )
      )
    }
  }

  const validatePattern = ([pattern, task]) => {
    validateTask(pattern, task)
    return [validateBraces(pattern, logger), task]
  }

  const validateEntry = (entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(configurationError(`[${index}]`, 'Should be an object.', entry))
      return
    }

    const { task } = entry
    const include = toArray(entry.include)
    const exclude = toArray(entry.exclude)
    validateTask(`[${index}].task`, task)

    if (!Array.isArray(include) || !include.every(isGlob)) {
      errors.push(
        configurationError(
          `[${index}].include`,
          'Should be a glob or an array of globs.',
          entry.include
        )
      )
      return
    }

    if (exclude !== undefined && (!Array.isArray(exclude) || !exclude.every(isGlob))) {
      errors.push(
        configurationError(
          `[${index}].exclude`,
          'Should be a glob or an array of globs.',
          entry.exclude
        )
      )
      return
    }

    return {
      include: include.map((pattern) => validateBraces(pattern, logger)),
      exclude: exclude?.map((pattern) => validateBraces(pattern, logger)),
      task,
    }
  }

  const validatedConfig = Array.isArray(config)
    ? entries.map(validateEntry)
    : Object.fromEntries(entries.map(validatePattern))

  if (errors.length) {
    const message = errors.join('\n\n')

    logger.error(failedToParseConfig(configPath, message))

    throw new Error(message)
  }

  debugLog('Validated config from `%s`:\n%O', configPath, config)

  return validatedConfig
}

/**
 * Runs config validation. Throws error if the config is not valid.
 * @param {Object} config
 * @param {string} configPath
 * @param {Logger} logger
 * @returns {Object} config
 */
export const validateConfig = (config, configPath, logger) => {
  try {
    return validateConfigLogic(config, configPath, logger)
  } catch (error) {
    logger.error(failedToParseConfig(configPath, error))
    throw error
  }
}
