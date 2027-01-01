import { describe, test } from 'vitest'

import { uglyJS } from './__fixtures__/files.js'
import { withGitIntegration } from './__utils__/withGitIntegration.js'

describe('lint-staged', () => {
  test(
    'handles passing flag-like filenames with the --relative option',
    withGitIntegration(async ({ execGit, expect, gitCommit, readFile, writeFile }) => {
      await writeFile('.lintstagedrc.json', JSON.stringify({ '--help': 'oxfmt' }))

      // Task becomes `oxfmt --help`
      await writeFile('--help', uglyJS)

      await execGit(['add', '.'])

      const result = await gitCommit({
        lintStaged: {
          relative: true,
          verbose: true,
        },
      })

      // Task printed oxfmt help output
      expect(result).toMatch('Usage: [-c=PATH] [PATH]...')
      expect(result).toMatch(
        'Single file, path or list of paths. Glob patterns are also supported.'
      )

      // File was not fixed
      expect(await readFile('--help')).toBe(uglyJS)
    })
  )
})
