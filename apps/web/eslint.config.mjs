import { createConfig } from '@pm/config/eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default [
  // `public/` holds static files copied as they are (the theme boot script, the brand assets).
  { ignores: ['dist/**', 'playwright-report/**', 'test-results/**', 'public/**'] },
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
  reactHooks.configs.flat.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    rules: {
      // Browser code has no Node runtime: configuration comes from `src/config/env.ts`.
      'no-restricted-globals': [
        'error',
        { name: 'process', message: 'Use import.meta.env through src/config/env.ts.' },
        { name: 'Buffer', message: 'Not available in the browser.' },
      ],
      // Standards §5: no console; React components are the only place JSX lives.
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { attributes: false } },
      ],
    },
  },
  {
    // Test files: Testing Library queries and fixtures are intentionally loose.
    files: ['src/**/*.test.{ts,tsx}'],
    rules: { 'max-lines': 'off' },
  },
  {
    // Plain Node scripts (build checks) run outside the browser.
    files: ['scripts/**/*.mjs', '*.config.ts'],
    languageOptions: { globals: globals.node },
  },
];
