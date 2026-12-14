import { inspect } from 'node:util'

import { blue, bold, red, yellow } from './colors.js'
import * as figures from './figures.js'

export const configurationError = (opt, helpMsg, value) =>
  `${red(`${figures.error()} Validation Error:`)}

  Invalid value for '${bold(opt)}': ${bold(inspect(value))}

  ${helpMsg}`

export const notGitRepo = () => red(`${figures.error()} Current directory is not a git directory!`)

export const failedGetStagedFiles = () => red(`${figures.error()} Failed to get staged files!`)

export const intentToAddNotSupported = (files) =>
  `${red(`${figures.error()} lint-staged refused to run with files staged with "--intent-to-add":`)}

${files.map((f) => `- ${f}`).join('\n')}
`

export const incorrectBraces = (before, after) =>
  yellow(
    `${figures.warning()} Detected incorrect braces with only single value: \`${before}\`. Reformatted as: \`${after}\`
`
  )

export const noConfiguration = () =>
  `${figures.error()} lint-staged could not find any valid configuration.`

export const noStagedFiles = () => `${figures.info()} lint-staged could not find any staged files.`

export const noTasks = () =>
  `${figures.info()} lint-staged could not find any staged files matching configured tasks.`

export const skippingBackup = (all, hasInitialCommit, diff) => {
  const reason =
    diff !== undefined
      ? '`--diff` was used'
      : (all
          ? '`--all` was used'
          : hasInitialCommit
            ? '`--no-backup` was used'
            : 'there’s no initial commit yet') + '. This might result in data loss'

  return yellow(`${figures.warning()} Skipping backup because ${reason}.\n`)
}

export const skippingHidePartiallyChanged = () =>
  yellow(
    `${figures.warning()} Skipping hiding unstaged changes from partially staged files because \`--no-hide-partially-staged\` was used.\n`
  )

export const deprecatedStash = (stash) => {
  const prefix = stash ? '--' : '--no-'
  return yellow(
    `${figures.warning()} \`${prefix}stash\` is deprecated. Use \`${prefix}backup\` instead. In the Node.js API, rename \`stash\` to \`backup\`.\n`
  )
}

export const deprecatedGitAdd = () =>
  yellow(
    `${figures.warning()} Some of your tasks use \`git add\` command. Please remove it from the config since all modifications made by tasks will be automatically added to the git commit index.
`
  )

export const taskError = () => 'Skipped because of errors from tasks.'

export const preventedTaskModifications = () =>
  `\n${figures.error()} lint-staged failed because \`--fail-on-changes\` was used.`

export const gitError = () =>
  `\n  ${red(`${figures.error()} lint-staged failed due to a git error.`)}`

export const invalidOption = (
  name,
  value,
  message
) => `${red(`${figures.error()} Validation Error:`)}

  Invalid value for option '${bold(name)}': ${bold(value)}

  ${message}

See https://github.com/lint-staged/lint-staged#command-line-flags`

export const preventedEmptyCommit = () => `
  ${yellow(`${figures.warning()} lint-staged prevented an empty git commit.
  Use the --allow-empty option to continue, or check your task configuration`)}
`

export const restoreBackupExample = (ref = '<ref>') => `To find lint-staged backups:
${blue(`> git for-each-ref refs/lint-staged/`)}

Restore backup on a clean working tree:
${blue(`> git stash apply --index ${ref}`)}

Remove a leftover backup:
${blue(`> git update-ref -d ${ref}`)}
`

export const failedToLoadConfig = (filepath) =>
  red(`${figures.error()} Failed to read config from file "${filepath}".`)

export const failedToParseConfig = (
  filepath,
  error
) => `${red(`${figures.error()} Failed to parse config from file "${filepath}".`)}

${error}

See https://github.com/lint-staged/lint-staged#configuration.`

export const unstagedChangesPatchLocation = () =>
  'Unstaged changes have been kept back in a patch file:'

export const minGitVersionRequired = (expected) =>
  red(`${figures.error()} lint-staged requires at least Git version ${bold(expected)}.

Please update Git: https://git-scm.com/downloads`)
