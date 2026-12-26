import { describe, it } from 'vitest'

import { groupFilesByConfig } from '../../lib/groupFilesByConfig.js'

describe('groupFilesByConfig', () => {
  const root = '/repo/.lintstagedrc.json'
  const nested = '/repo/nested/.lintstagedrc.json'

  it.for([
    [{ '../*.js': 'lint' }, nested],
    [[{ include: ['*.js', '../*.js'], task: 'lint' }], nested],
    [{ '..cache/*.js': 'lint' }, root],
    [[{ include: ['..cache/*.js'], task: 'lint' }], root],
    [[{ include: ['*.js'], exclude: ['../*.js'], task: 'lint' }], root],
  ])('should assign the parent file to $1 given $0', async ([config, owner], { expect }) => {
    const files = [{ filepath: '/repo/file.js', status: 'M' }]
    const result = await groupFilesByConfig({
      configs: { [nested]: config, [root]: { '*.js': 'format' } },
      files,
    })

    expect(result[owner].files).toEqual(files)
    expect(result[owner === root ? nested : root].files).toEqual([])
  })

  it('should return no groups in single-config mode when configs are empty', async ({ expect }) => {
    const result = await groupFilesByConfig({
      configs: {},
      files: [],
      singleConfigMode: true,
    })

    expect(result).toEqual({})
  })

  it('should assign files only to the first config in the same directory', async ({ expect }) => {
    const firstConfig = { '*.js': 'eslint' }
    const secondConfig = { '*.js': 'prettier --write' }

    /** @type {import('../../lib/getStagedFiles.js').StagedFile[]} */
    const files = [
      { filepath: '/repo/file.js', status: 'M' },
      { filepath: '/repo/nested/file.js', status: 'A' },
    ]

    const result = await groupFilesByConfig({
      configs: {
        '/repo/.lintstagedrc.json': firstConfig,
        '/repo/lint-staged.config.js': secondConfig,
      },
      files,
    })

    expect(result).toEqual({
      '/repo/.lintstagedrc.json': { config: firstConfig, files },
      '/repo/lint-staged.config.js': { config: secondConfig, files: [] },
    })
  })
})
