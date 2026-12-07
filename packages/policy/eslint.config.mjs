import { createConfig } from '@pm/config/eslint';

export default [
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
  {
    // Generated from spec 01: length follows the spec, not a style choice.
    files: ['src/generated/**'],
    rules: { 'max-lines': 'off' },
  },
];
