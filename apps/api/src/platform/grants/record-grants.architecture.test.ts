import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// The grant functions write no audit event; RecordGrantService does, in the same transaction. A
// module that called them in its own SQL would share a record without a trace, so only the service may.

const SRC = join(import.meta.dirname, '..', '..');
const SERVICE = join('platform', 'grants', 'record-grant.service.ts');

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(path);
    }
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });
}

describe('record grants', () => {
  it('are granted and revoked only through RecordGrantService', () => {
    const callers = sourceFiles(SRC)
      .filter((file) =>
        /(grant|revoke)_(record|step_reviewer)_access\s*\(/.test(readFileSync(file, 'utf8')),
      )
      .map((file) => relative(SRC, file));

    expect(callers).toEqual([SERVICE]);
  });
});
