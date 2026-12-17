import makeConsoleMock from 'consolemock'
import { beforeEach, describe, it } from 'vitest'

import { validateConfig } from '../../lib/validateConfig.js'

const configPath = '.lintstagedrc.json'

describe('validateConfig', () => {
  let logger

  beforeEach(() => {
    logger = makeConsoleMock()
  })

  describe('array configuration', () => {
    it('should normalize string globs and preserve the tasks in order', ({ expect }) => {
      const task = () => 'tsc'
      const config = [
        { include: '*.ts', exclude: '*.spec.ts', task: ['prettier', 'eslint'] },
        { include: ['*.ts', '*.tsx'], task },
        { include: [], exclude: [], task: 'lint' },
      ]

      expect(validateConfig(config, configPath, logger)).toEqual([
        { include: ['*.ts'], exclude: ['*.spec.ts'], task: ['prettier', 'eslint'] },
        { include: ['*.ts', '*.tsx'], task },
        { include: [], exclude: [], task: 'lint' },
      ])
      expect(logger.printHistory()).toEqual('')
    })

    it('should correct invalid braces in both include and exclude globs', ({ expect }) => {
      const config = [
        { include: ['*.{js}', '*.ts'], exclude: ['dist/**', '*.{min.js}'], task: 'lint' },
      ]

      expect(validateConfig(config, configPath, logger)).toEqual([
        { include: ['*.js', '*.ts'], exclude: ['dist/**', '*.min.js'], task: 'lint' },
      ])
      expect(logger.history()).toHaveLength(2)
    })

    it('should reject an empty configuration', ({ expect }) => {
      expect(() => validateConfig([], configPath, logger)).toThrow(
        'Configuration should not be empty'
      )
    })

    it.for([
      [null, '[1]'],
      ['lint', '[1]'],
      [[], '[1]'],
      [{ task: 'lint' }, '[1].include'],
      [{ include: '', task: 'lint' }, '[1].include'],
      [{ include: ['*.js', false], task: 'lint' }, '[1].include'],
      [{ include: '*.js', exclude: null, task: 'lint' }, '[1].exclude'],
      [{ include: '*.js', exclude: '', task: 'lint' }, '[1].exclude'],
      [{ include: '*.js', exclude: ['*.spec.js', 1], task: 'lint' }, '[1].exclude'],
      [{ include: '*.js' }, '[1].task'],
      [{ include: '*.js', task: [false] }, '[1].task'],
    ])('should report the location of invalid entry %j', ([entry, location], { expect }) => {
      const config = [{ include: '*.css', task: 'stylelint' }, entry]

      expect(() => validateConfig(config, configPath, logger)).toThrow(
        `Invalid value for '${location}'`
      )
    })
  })

  it('should throw and should print validation errors for invalid config', ({ expect }) => {
    const invalidConfig = 'test'

    expect(() =>
      validateConfig(invalidConfig, configPath, logger)
    ).toThrowErrorMatchingInlineSnapshot(`[Error: Configuration should be an object or a function]`)
  })

  it('should throw and should print validation errors for invalid config 2', ({ expect }) => {
    const invalidConfig = {
      foo: false,
    }

    expect(() => validateConfig(invalidConfig, configPath, logger))
      .toThrowErrorMatchingInlineSnapshot(`
      [Error: ✖ Validation Error:

        Invalid value for 'foo': false

        Should be a string, a function, an object or an array of strings and functions.]
    `)
  })

  it('should throw and should print validation errors for invalid config 3', ({ expect }) => {
    const invalidConfig = {
      '*.js': [false],
    }

    expect(() => validateConfig(invalidConfig, configPath, logger))
      .toThrowErrorMatchingInlineSnapshot(`
      [Error: ✖ Validation Error:

        Invalid value for '*.js': [ false ]

        Should be an array of strings or functions, or single-level nested array or strings of functions.]
    `)
  })

  it('should throw and should print validation errors for invalid config 4', ({ expect }) => {
    const invalidConfig = {
      '*.js': ['foo', ['bar', ['baz']]],
    }

    expect(() => validateConfig(invalidConfig, configPath, logger))
      .toThrowErrorMatchingInlineSnapshot(`
      [Error: ✖ Validation Error:

        Invalid value for '*.js': [ 'foo', [ 'bar', [ 'baz' ] ] ]

        Should be an array of strings or functions, or single-level nested array or strings of functions.]
    `)
  })

  it('should throw and should print validation errors for invalid object config', ({ expect }) => {
    const invalidConfig = {
      '*.js': {
        title: 'Running a custom task',
      },
    }

    expect(() => validateConfig(invalidConfig, configPath, logger))
      .toThrowErrorMatchingInlineSnapshot(`
      [Error: ✖ Validation Error:

        Invalid value for '*.js': { title: 'Running a custom task' }

        Function task should contain \`title\` and \`task\` fields, where \`title\` should be a string and \`task\` should be a function.]
    `)
  })

  it('should not throw and should print nothing for valid object config', ({ expect }) => {
    const validObjectConfig = {
      '*.js': {
        title: 'Running a custom task',
        task: async (files) => {
          console.log(files)
        },
      },
    }

    expect(() => validateConfig(validObjectConfig, configPath, logger)).not.toThrow()
    expect(logger.printHistory()).toEqual('')
  })

  it('should throw for empty config', ({ expect }) => {
    expect(() => validateConfig({}, configPath, logger)).toThrowErrorMatchingInlineSnapshot(
      `[Error: Configuration should not be empty]`
    )
  })

  it('should wrap function config into object', ({ expect }) => {
    const functionConfig = (stagedFiles) => [`oxfmt --fix ${stagedFiles}', 'git add`]

    expect(validateConfig(functionConfig, configPath, logger)).toEqual({
      '*': functionConfig,
    })
    expect(logger.printHistory()).toEqual('')
  })

  it('should not throw and should print nothing for valid config', ({ expect }) => {
    const validSimpleConfig = {
      '*.js': ['oxfmt --fix', 'git add'],
    }

    expect(() => validateConfig(validSimpleConfig, configPath, logger)).not.toThrow()
    expect(logger.printHistory()).toEqual('')
  })

  it('should not throw and should print nothing for function task', ({ expect }) => {
    const functionTask = {
      '*.js': (filenames) => {
        const files = filenames.join(' ')
        return `eslint --fix ${files} && git add ${files}`
      },
      '*.css': [(filenames) => filenames.map((filename) => `eslint --fix ${filename}`)],
    }

    expect(() => validateConfig(functionTask, configPath, logger)).not.toThrow()
    expect(logger.printHistory()).toEqual('')
  })
})
