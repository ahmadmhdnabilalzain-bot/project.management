import { createConfig } from '@pm/config/eslint';

// Design forms-builder.md §2.1 and §2.5.7: tenants author the expressions this package
// runs, so no code-generation path and no host access may ever enter it.
const noHostAccess = {
  files: ['src/**/*.ts'],
  // Tests may read fixtures and plant canaries; the source-scan test covers the shipped source.
  ignores: ['src/**/*.test.ts'],
  rules: {
    'no-eval': 'error',
    'no-new-func': 'error',
    'no-implied-eval': 'error',
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            group: ['node:*', 'fs', 'path', 'vm', 'child_process', 'crypto'],
            message: 'No Node built-ins in @pm/forms (pure, runs on web and mobile).',
          },
          {
            group: ['@pm/contracts', '@pm/contracts/*'],
            message: 'contracts imports forms types, not the reverse (design §3.3).',
          },
        ],
      },
    ],
    'no-restricted-globals': ['error', 'process', 'require', 'globalThis'],
    'no-restricted-syntax': [
      'error',
      { selector: 'ImportExpression', message: 'Dynamic import is forbidden in @pm/forms.' },
      {
        selector: "NewExpression[callee.name='Date'][arguments.length=0]",
        message: 'No clock: time is passed in.',
      },
      {
        selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
        message: 'No clock: time is passed in.',
      },
      {
        selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']",
        message: 'No randomness: determinism is a requirement.',
      },
    ],
  },
};

export default [...createConfig({ tsconfigRootDir: import.meta.dirname }), noHostAccess];
