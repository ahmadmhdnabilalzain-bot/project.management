#!/usr/bin/env node
import { readFileSync } from 'node:fs';

import { runCli } from './cli-run.js';

process.exitCode = runCli(process.argv.slice(2), {
  readFile: (path) => readFileSync(path, 'utf8'),
  write: (text) => process.stdout.write(text),
  now: () => new Date().toISOString(),
});
