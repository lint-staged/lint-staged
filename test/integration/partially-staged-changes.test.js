import { describe, test } from 'vitest'

import * as configFixtures from './__fixtures__/configs.js'
import * as fileFixtures from './__fixtures__/files.js'
import { addConfigFileSerializer } from './__utils__/addConfigFileSerializer.js'
import { withGitIntegration } from './__utils__/withGitIntegration.js'

addConfigFileSerializer()

describe('lint-staged', () => {
  test(
    'commits partial change from partially staged file when no errors from linter',
    withGitIntegration(async ({ appendFile, execGit, expect, gitCommit, readFile }) => {
      await appendFile('.lintstagedrc.json', JSON.stringify(configFixtures.oxfmtListDifferent))

      // Stage pretty file
      await appendFile('test.js', fileFixtures.prettyJS)
      await execGit(['add', 'test.js'])

      // Edit pretty file but do not stage changes
      const appended = `\nconsole.log("test");\n`
      await appendFile('test.js', appended)

      const output = await gitCommit()

      expect(output).toMatch('Hiding unstaged changes to partially staged files')
      expect(output).toMatch('Staging changes from tasks…')
      expect(output).toMatch('Restoring unstaged changes…')

      // Nothing is wrong, so a new commit is created and file is pretty
      expect(await execGit(['rev-list', '--count', 'HEAD'])).toEqual('2')
      expect(await execGit(['log', '-1', '--pretty=%B'])).toMatch('test')

      // Latest commit contains pretty file
      // `git show` strips empty line from here here
      expect(await execGit(['show', 'HEAD:test.js'])).toEqual(fileFixtures.prettyJS.trim())

      // Since edit was not staged, the file is still modified
      const status = await execGit(['status'])
      expect(status).toMatch('modified:   test.js')
      expect(status).toMatch('no changes added to commit')

      expect(await readFile('test.js')).toEqual(fileFixtures.prettyJS + appended)
    })
  )

  test(
    'commits partial change from partially staged file when no errors from linter and linter modifies file',
    withGitIntegration(async ({ execGit, expect, gitCommit, readFile, writeFile }) => {
      await writeFile('.lintstagedrc.json', JSON.stringify(configFixtures.oxfmtWrite))

      // The formatter changes the object, while the unstaged edit is inside the function.
      const edits =
        '\nfunction logMessage() {\n  const message = "hello";\n  console.log(message);\n}\n'
      const unstagedEdits = edits.replace('console.log', 'console.warn')
      await writeFile('test.js', fileFixtures.uglyJS + edits)
      await execGit(['add', 'test.js'])
      await writeFile('test.js', fileFixtures.uglyJS + unstagedEdits)

      await gitCommit()

      // Nothing is wrong, so a new commit is created and file is pretty
      expect(await execGit(['rev-list', '--count', 'HEAD'])).toEqual('2')
      expect(await execGit(['log', '-1', '--pretty=%B'])).toMatch('test')

      // Latest commit contains the formatted object and the original function.
      expect(await execGit(['show', 'HEAD:test.js'])).toEqual(
        (fileFixtures.prettyJS + edits).trim()
      )

      // Nothing is staged
      const status = await execGit(['status'])
      expect(status).toMatch('modified:   test.js')
      expect(status).toMatch('no changes added to commit')

      // File is pretty, and has been edited
      expect(await readFile('test.js')).toEqual(fileFixtures.prettyJS + unstagedEdits)
    })
  )

  test(
    'uses surrounding context to restore unstaged changes to partially staged files on correct lines',
    withGitIntegration(async ({ execGit, expect, gitCommit, readFile, writeFile }) => {
      const base = `function demo(a, b) {
  const first = a + b;
  const second = "original";
  return { first, second };
}
`
      await writeFile('a.js', base)
      await execGit(['add', 'a.js'])
      await execGit(['commit', '-m', 'base'])

      const longLine =
        '  const first = [a + b, a * 2, b * 2, a + 100, b + 200, a + 300, b + 400, a + 500].reduce((x, y) => x + y, 0);'
      const staged = base.replace('  const first = a + b;', longLine)
      await writeFile('a.js', staged)
      await execGit(['add', 'a.js'])

      const second = '  const second = "original";\n'
      const unstaged = '  const unstaged = "belongs after second";\n'
      await writeFile('a.js', staged.replace(second, second + unstaged))

      expect(await readFile('a.js')).toMatchInlineSnapshot(`
        "function demo(a, b) {
          const first = [a + b, a * 2, b * 2, a + 100, b + 200, a + 300, b + 400, a + 500].reduce((x, y) => x + y, 0);
          const second = "original";
          const unstaged = "belongs after second";
          return { first, second };
        }
        "
      `)

      await gitCommit({ lintStaged: { config: configFixtures.oxfmtWrite } })

      expect(await readFile('a.js')).toMatchInlineSnapshot(`
        "function demo(a, b) {
          const first = [a + b, a * 2, b * 2, a + 100, b + 200, a + 300, b + 400, a + 500].reduce(
            (x, y) => x + y,
            0,
          );
          const second = "original";
          const unstaged = "belongs after second";
          return { first, second };
        }
        "
      `)

      /** The 3-way restore fallback didn't apply unstaged changes to the commit  */
      expect(await execGit(['show', 'HEAD:a.js'])).not.toContain('const unstaged')
    })
  )

  test(
    'aborts the commit when a formatter rewrites the final line before an unstaged EOF append',
    withGitIntegration(async ({ appendFile, execGit, expect, gitCommit, readFile, writeFile }) => {
      await writeFile('test.js', fileFixtures.uglyJS)
      await execGit(['add', 'test.js'])
      const appended = '\n\nconsole.log("test");\n'
      await appendFile('test.js', appended)
      const originalHead = await execGit(['rev-parse', 'HEAD'])

      // oxfmt changes the closing `}` to `};`, right where the unstaged append begins.
      await expect(
        gitCommit({ lintStaged: { config: configFixtures.oxfmtWrite } })
      ).rejects.toThrow('Failed to restore unstaged changes!')

      expect(await execGit(['rev-parse', 'HEAD'])).toBe(originalHead)
      expect(await execGit(['show', ':test.js'], { trim: false })).toBe(fileFixtures.uglyJS)
      expect(await readFile('test.js')).toBe(fileFixtures.uglyJS + appended)
    })
  )

  test(
    'fails to commit partial change from partially staged file when errors from linter',
    withGitIntegration(async ({ appendFile, execGit, expect, gitCommit, readFile }) => {
      await appendFile('.lintstagedrc.json', JSON.stringify(configFixtures.oxfmtListDifferent))

      // Stage ugly file
      await appendFile('test.js', fileFixtures.uglyJS)
      await execGit(['add', 'test.js'])

      // Edit ugly file but do not stage changes
      const appended = '\nconsole.log("test");\n'
      await appendFile('test.js', appended)
      const status = await execGit(['status'])

      // Run lint-staged with `oxfmt --list-different` to break the linter
      await expect(gitCommit(configFixtures.oxfmtListDifferent)).rejects.toThrow(
        'Reverting to original state because of errors'
      )

      // Something was wrong so the repo is returned to original state
      expect(await execGit(['rev-list', '--count', 'HEAD'])).toEqual('1')
      expect(await execGit(['log', '-1', '--pretty=%B'])).toMatch('initial commit')
      expect(await execGit(['status'])).toEqual(status)
      expect(await readFile('test.js')).toEqual(fileFixtures.uglyJS + appended)
    })
  )

  test(
    'fails to commit partial change from partially staged file when errors from linter and linter modifies files',
    withGitIntegration(async ({ appendFile, execGit, expect, gitCommit, readFile }) => {
      await appendFile('.lintstagedrc.json', JSON.stringify(configFixtures.oxfmtWrite))

      // Add unfixable file to commit so `oxfmt --write` breaks
      await appendFile('test.js', fileFixtures.invalidJS)
      await execGit(['add', 'test.js'])

      // Edit unfixable file but do not stage changes
      const appended = '\nconsole.log("test");\n'
      await appendFile('test.js', appended)
      const status = await execGit(['status'])

      await expect(gitCommit()).rejects.toThrow('Reverting to original state because of errors')

      // Something was wrong so the repo is returned to original state
      expect(await execGit(['rev-list', '--count', 'HEAD'])).toEqual('1')
      expect(await execGit(['log', '-1', '--pretty=%B'])).toMatch('initial commit')
      expect(await execGit(['status'])).toEqual(status)
      expect(await readFile('test.js')).toEqual(fileFixtures.invalidJS + appended)
    })
  )
})
