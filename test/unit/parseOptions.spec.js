import { describe, it } from 'vitest'

import { parseOptions } from '../../lib/parseOptions.js'

describe('parseOptions', () => {
  it('should apply default options', ({ expect }) => {
    expect(parseOptions()).toMatchObject({
      allowEmpty: false,
      concurrent: true,
      continueOnError: false,
      debug: false,
      failOnChanges: false,
      hideAll: false,
      hidePartiallyStaged: true,
      hideUnstaged: false,
      quiet: false,
      relative: false,
      revert: true,
      backup: true,
      verbose: false,
    })
  })

  it('should preserve boolean and number options', ({ expect }) => {
    expect(parseOptions({ concurrent: false, maxArgLength: 100 })).toMatchObject({
      concurrent: false,
      maxArgLength: 100,
    })
  })

  it('should disable backup and revert when using diff', ({ expect }) => {
    expect(parseOptions({ diff: 'main...HEAD' })).toMatchObject({
      backup: false,
      revert: false,
    })
  })

  it('should disable revert when using failOnChanges', ({ expect }) => {
    expect(parseOptions({ failOnChanges: true }).revert).toBe(false)
  })

  it('should disable revert when backup is disabled', ({ expect }) => {
    expect(parseOptions({ backup: false }).revert).toBe(false)
  })

  it('should disable backup and revert when deprecated stash option is false', ({ expect }) => {
    expect(parseOptions({ stash: false })).toMatchObject({
      backup: false,
      revert: false,
      stash: false,
    })
  })

  it('should give `backup option precedence over deprecated stash option', ({ expect }) => {
    expect(parseOptions({ backup: false, stash: true }).backup).toBe(false)
  })

  it('should preserve explicit backup and revert options', ({ expect }) => {
    expect(
      parseOptions({ diff: 'main...HEAD', failOnChanges: true, backup: true, revert: true })
    ).toMatchObject({
      backup: true,
      revert: true,
    })
  })

  it('should disable hidePartiallyStaged when using hideUnstaged', ({ expect }) => {
    expect(parseOptions({ hideUnstaged: true }).hidePartiallyStaged).toBe(false)
  })

  it('should disable narrower hide options when using hideAll', ({ expect }) => {
    expect(
      parseOptions({ hideAll: true, hidePartiallyStaged: true, hideUnstaged: true })
    ).toMatchObject({
      hidePartiallyStaged: false,
      hideUnstaged: false,
    })
  })
})
