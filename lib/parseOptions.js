import { supportsColors } from './colors.js'
import { createDebug } from './debug.js'
import { getMaxArgLength } from './getMaxArgLength.js'

const debugLog = createDebug('lint-staged:parseOptions')

/** @param {import('./index').Options} [options] */
export const parseOptions = ({
  all,
  allowEmpty,
  color,
  concurrent,
  config: configObject,
  configPath,
  continueOnError,
  cwd,
  debug,
  diff,
  diffFilter,
  failOnChanges,
  hideAll,
  hidePartiallyStaged,
  hideUnstaged,
  maxArgLength,
  quiet,
  relative,
  revert,
  backup,
  stash,
  verbose,
} = {}) => {
  backup ??= stash

  if (all) {
    // Disable backups by default when including all files
    backup ??= false
    // Do not fail when there are no changes by default when including all files
    allowEmpty ??= true
  }

  if (hideAll) {
    hidePartiallyStaged = false // becomes redundant
    hideUnstaged = false // becomes redundant
  } else if (hideUnstaged) {
    hidePartiallyStaged = false // becomes redundant
  }

  // Set defaults after implications
  all ??= false
  allowEmpty ??= false
  color ??= supportsColors()
  concurrent ??= true
  continueOnError ??= false
  debug ??= false
  failOnChanges ??= false
  hideAll ??= false
  hideUnstaged ??= false
  hidePartiallyStaged ??= true
  maxArgLength ??= getMaxArgLength()
  quiet ??= false
  relative ??= false
  backup ??= diff === undefined
  revert ??= !failOnChanges && !!backup
  verbose ??= false

  const options = {
    all,
    allowEmpty,
    color,
    concurrent,
    configObject,
    configPath,
    continueOnError,
    cwd,
    debug,
    diff,
    diffFilter,
    failOnChanges,
    hideAll,
    hidePartiallyStaged,
    hideUnstaged,
    maxArgLength,
    quiet,
    relative,
    revert,
    backup,
    /** @deprecated Use `backup` instead */
    stash,
    verbose,
  }

  debugLog('Parsed options: %o', options)

  return options
}
