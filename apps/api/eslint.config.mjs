import { createConfig } from '@pm/config/eslint';

export default [
  // The converter's Python environment, when a developer has made one. It is not ours to lint.
  { ignores: ['cad-converter/.venv/**'] },
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
];
