// CLI: fails (exit 1) when apps/web uses physical-direction utilities. Run by `pnpm lint`.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatViolations, scanPaths } from './physical-direction.mjs';

const webRoot = resolve(import.meta.dirname, '..');
const targets = [resolve(webRoot, 'src'), resolve(webRoot, 'index.html')].filter(existsSync);
const violations = scanPaths(targets);

if (violations.length > 0) {
  process.stderr.write(
    `Physical-direction utilities break RTL (Arabic). Use logical ones:\n${formatViolations(violations)}\n`,
  );
  process.exit(1);
}
process.stdout.write('physical-direction check: no violations\n');
