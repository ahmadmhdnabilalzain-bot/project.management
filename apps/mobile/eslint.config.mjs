import { createConfig } from '@pm/config/eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  { ignores: ['dist/**', '.expo/**', 'expo-env.d.ts'] },
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
  reactHooks.configs.flat.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { attributes: false } },
      ],
    },
  },
  {
    // The router and the in-app web page both take a module's default export.
    files: ['app/**/*.tsx', 'src/ui/sheet.tsx', '*.config.ts'],
    rules: { 'no-restricted-exports': 'off' },
  },
  { files: ['**/*.test.ts'], rules: { 'max-lines': 'off' } },
];
