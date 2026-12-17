/**
 * TypeScript helper to define `lint-staged` configuration.
 * Use as the default export in a configuration file like `lint-staged.config.js`.
 *
 * @template {import('./config.d.ts').Configuration} C
 * @param {C} configuration
 * @returns {C}
 *
 * @example
 * export default defineConfig({
 *   "*.js": ["prettier --check", "eslint"]
 * })
 */
export function defineConfig(configuration) {
  return configuration
}
