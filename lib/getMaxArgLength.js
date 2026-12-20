/**
 * Get the maximum length of a command-line argument string based on current platform
 *
 * @see https://serverfault.com/questions/69430/what-is-the-maximum-length-of-a-command-line-in-mac-os-x
 * @see https://support.microsoft.com/en-us/help/830473/command-prompt-cmd-exe-command-line-string-limitation
 * @see https://unix.stackexchange.com/a/120652
 *
 * @warn On Windows `eslint` might resolve to `eslint.cmd`, and filename arguments might be quoted.
 * Use half the real maximum command line length so complex logic hopefully isn't needed.
 *
 * @see https://learn.microsoft.com/en-us/troubleshoot/windows-server/setup-upgrade-and-drivers/filenames-with-spaces-require-quotation-mark
 * @see https://github.com/libuv/libuv/blob/a60e2b5593721950ea6ecd54f7da92e72365d653/src/win/process.c#L532-L534
 */
export const getMaxArgLength = (platform = process.platform) => {
  switch (platform) {
    case 'darwin':
      return 262_144
    case 'win32':
      return 4_095 // real value is 8_191
    default:
      return 131_072
  }
}
