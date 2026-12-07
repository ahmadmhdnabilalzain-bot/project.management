import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Shared ESLint flat-config preset: typescript-eslint strict-type-checked plus
 * the repo's rules from docs/ENGINEERING_STANDARDS.md.
 *
 * @param {object} options
 * @param {string} options.tsconfigRootDir Directory holding the consumer's tsconfig.json.
 * @returns {import('eslint').Linter.Config[]}
 */
export function createConfig({ tsconfigRootDir }) {
  return tseslint.config(
    { ignores: ['dist/**', 'coverage/**', 'node_modules/**', 'drizzle/**'] },
    js.configs.recommended,
    ...tseslint.configs.strictTypeChecked,
    ...tseslint.configs.stylisticTypeChecked,
    {
      languageOptions: {
        globals: globals.node,
        parserOptions: {
          projectService: true,
          tsconfigRootDir,
        },
      },
      rules: {
        // Standards §3: no `any`; a justified exception needs an adjacent comment.
        '@typescript-eslint/no-explicit-any': 'error',
        '@typescript-eslint/ban-ts-comment': [
          'error',
          { 'ts-expect-error': 'allow-with-description', minimumDescriptionLength: 10 },
        ],
        // Standards §2: named exports only, so modules expose one explicit surface.
        'no-restricted-exports': ['error', { restrictDefaultExports: { direct: true } }],
        // Standards §5: use the logger, never console.
        'no-console': 'error',
        '@typescript-eslint/consistent-type-imports': [
          'error',
          { fixStyle: 'inline-type-imports', prefer: 'type-imports' },
        ],
        '@typescript-eslint/no-unused-vars': [
          'error',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
        ],
        '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
        // Standards §2: functions stay small and nesting shallow.
        // Nest modules are empty decorated classes by design.
        '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
        'max-depth': ['warn', 3],
        'max-lines': ['warn', { max: 300, skipBlankLines: true, skipComments: true }],
      },
    },
    {
      // Plain-JS config files are not part of any tsconfig project.
      files: ['**/*.{js,mjs,cjs}'],
      ...tseslint.configs.disableTypeChecked,
    },
    {
      // Tooling configs must default-export by convention.
      files: ['**/*.config.{ts,mjs,js}', '**/prettier/index.mjs'],
      rules: { 'no-restricted-exports': 'off' },
    },
    prettier,
  );
}
