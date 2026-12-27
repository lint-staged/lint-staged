import path from 'node:path'

import { describe, test } from 'vitest'

import { prettyJS, uglyJS } from './__fixtures__/files.js'
import { withGitIntegration } from './__utils__/withGitIntegration.js'

describe('lint-staged', () => {
  test(
    'fails when linter creates a .git/index.lock',
    withGitIntegration(
      async ({ appendFile, cwd, execGit, expect, gitCommit, readFile, removeFile, writeFile }) => {
        // Stage ugly file
        await appendFile('test.js', uglyJS)
        await execGit(['add', 'test.js'])

        // Edit ugly file but do not stage changes
        const appended = '\n\nconsole.log("test");\n'
        await appendFile('test.js', appended)
        expect(await readFile('test.js')).toEqual(uglyJS + appended)

        await writeFile(
          'add-git-lock.mjs',
          `
          import fs from 'node:fs/promises'
          import path from 'node:path'
          await fs.writeFile(path.join('.git', 'index.lock'), '')`
        )

        const diff = await execGit(['diff'])

        // Run lint-staged with `oxfmt --write` and commit pretty file
        // The task creates a git lock file and runs `git add` to simulate failure
        await expect(
          gitCommit({
            lintStaged: {
              config: [
                {
                  include: '*.js',
                  task: (files) => [
                    `node ${path.join(cwd, 'add-git-lock.mjs')}`,
                    `oxfmt --write ${files.join(' ')}`,
                    `git add ${files.join(' ')}`,
                  ],
                },
              ],
            },
          })
        ).rejects.toThrow('lint-staged failed due to a git error')

        // Something was wrong so new commit wasn't created
        expect(await execGit(['rev-list', '--count', 'HEAD'])).toEqual('1')
        expect(await execGit(['log', '-1', '--pretty=%B'])).toMatch('initial commit')

        // But local modifications are gone
        expect(await execGit(['diff'])).not.toEqual(diff)
        expect(await execGit(['diff'])).toMatchInlineSnapshot(`
        "diff --git a/test.js b/test.js
        index 1eff6a0..8baadc8 100644
        --- a/test.js
        +++ b/test.js
        @@ -1,3 +1,3 @@
         module.exports = {
        -    'foo': 'bar'
        -}
        +  foo: "bar",
        +};"
      `)

        expect(await readFile('test.js')).not.toEqual(uglyJS + appended)
        expect(await readFile('test.js')).toEqual(prettyJS)

        // Remove lock file
        await removeFile(`.git/index.lock`)

        // Recover the original index and working tree from the leftover backup.
        const backupRef = await execGit([
          'for-each-ref',
          '--format=%(refname)',
          'refs/lint-staged/',
        ])
        expect(backupRef).toMatch('refs/lint-staged/')
        await execGit(['reset', '--hard'])
        await execGit(['stash', 'apply', '--index', backupRef])

        expect(await execGit(['diff'])).toEqual(diff)
        expect(await readFile('test.js')).toEqual(uglyJS + appended)
      }
    )
  )
})
