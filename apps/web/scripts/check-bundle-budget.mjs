// CLI: fails the build (exit 1) when the initial JS exceeds the budget. Run by `pnpm build`.
import { resolve } from 'node:path';
import { INITIAL_JS_BUDGET_BYTES, isWithinBudget, measureInitialJs } from './bundle-budget.mjs';

const { files, totalGzipBytes } = measureInitialJs(resolve(import.meta.dirname, '..', 'dist'));
const kb = (bytes) => (bytes / 1000).toFixed(1);

for (const file of files) process.stdout.write(`  ${file.url}  ${kb(file.gzipBytes)} KB gzip\n`);
process.stdout.write(
  `initial JS: ${kb(totalGzipBytes)} KB gzip (budget ${kb(INITIAL_JS_BUDGET_BYTES)} KB)\n`,
);

if (!isWithinBudget(totalGzipBytes)) {
  process.stderr.write(
    `Bundle budget exceeded by ${kb(totalGzipBytes - INITIAL_JS_BUDGET_BYTES)} KB. ` +
      'Lazy-load a route or drop a dependency; do not raise the budget without a leader-approved ADR.\n',
  );
  process.exit(1);
}
