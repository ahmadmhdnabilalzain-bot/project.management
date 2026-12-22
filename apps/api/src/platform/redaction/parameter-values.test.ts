import { stdSerializers } from 'pino';
import { describe, expect, it } from 'vitest';
import { sanitizeSerializedError } from './sensitive-data.js';

/** A bound value may look like anything, also like a stack frame (RULINGS §22: comments). */
const VALUE = 'first line\n    at the north gate\n    at secretplace (/x.ts:1:1)';

const clean = (error: Error) =>
  sanitizeSerializedError(stdSerializers.errWithCause(error)) as Record<string, string>;

describe('bound values of a failed query', () => {
  const failed = () => new Error(`Failed query: insert into t values ($1)\nparams: ${VALUE}`);

  it('are cut from the message and the stack, whatever their lines look like', () => {
    const cleaned = clean(failed());

    expect(JSON.stringify(cleaned)).not.toMatch(/north gate|secretplace|first line/);
    expect(cleaned['stack']).toContain('parameter-values.test.ts');
  });

  it('are cut for a database error that carries a code too', () => {
    const cleaned = clean(Object.assign(failed(), { code: '23514', table: 't' }));

    expect(JSON.stringify(cleaned)).not.toMatch(/north gate|secretplace|first line/);
    expect(cleaned['stack']).toContain('parameter-values.test.ts');
  });

  it('are cut when the stack no longer repeats the message', () => {
    const error = failed();
    error.stack = `Error: other header\nparams: ${VALUE}`;

    expect(JSON.stringify(clean(error))).not.toMatch(/north gate|secretplace|first line/);
  });
});
