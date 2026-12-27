import picomatch from 'picomatch'

/**
 * Match staged files against configured includes and excludes.
 *
 * @param {import('./getStagedFiles.js').StagedFile[]} files
 * @param {string | string[]} include
 * @param {string} [cwd]
 * @param {string[]} [exclude]
 */
export const matchFiles = (files, include, cwd = process.cwd(), exclude) => {
  /**
   * If the patterns don't look like paths, enable `matchBase` to
   * match against filenames in every directory. This makes `*.js`
   * match both `test.js` and `subdirectory/test.js`.
   */
  const matchBase = [include, exclude ?? []].flat().every((glob) => !glob.includes('/'))

  const isMatch = picomatch(include, {
    cwd,
    dot: true,
    ignore: exclude,
    matchBase,
    posixSlashes: true,
    strictBrackets: true,
  })

  return files.filter((file) => isMatch(file.filepath))
}
