import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SOURCE = fileURLToPath(new URL('../../', import.meta.url));

const files = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return files(path);
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
  });

describe('who may send email', () => {
  it('is only the send of documents, notification mail and the worker that sets them up', () => {
    const importers = files(SOURCE)
      .filter((path) => !path.includes(join('platform', 'email')))
      .filter((path) =>
        /from '[^']*platform\/email\/|from '\.\.?\/email\//.test(readFileSync(path, 'utf8')),
      )
      .map((path) => relative(SOURCE, path));

    expect(importers.sort()).toEqual([
      'modules/document-control/sends/send.consumer.ts',
      'modules/platform/notifications/mail/mail-settings.ts',
      'processes/worker-process.ts',
    ]);
  });
});
