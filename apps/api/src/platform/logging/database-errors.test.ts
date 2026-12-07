import { describe, expect, it } from 'vitest';
import { createCapturingLogger } from '../../../test/support/capturing-logger.js';

describe('database error redaction (threat model T-29)', () => {
  /** Shaped like a Drizzle error wrapping a pg unique violation. */
  function databaseError(): Error {
    const pgError = Object.assign(new Error('duplicate key value violates unique constraint "k"'), {
      code: '23505',
      severity: 'ERROR',
      constraint: 'k',
      detail: 'Key (passport)=(DETAIL-VALUE) already exists.',
      where: 'PL/pgSQL function f() line 3 at SQL statement WHERE-VALUE',
      hint: 'HINT-VALUE',
      internalQuery: 'select INTERNAL-VALUE',
      parameters: ['PARAM-VALUE'],
    });
    return Object.assign(
      new Error('Failed query: insert into workers (passport) values ($1)\nparams: PARAM-VALUE', {
        cause: pgError,
      }),
      { query: 'insert into workers (passport) values ($1)', params: ['PARAM-VALUE'] },
    );
  }

  const forbidden = ['DETAIL-VALUE', 'WHERE-VALUE', 'HINT-VALUE', 'INTERNAL-VALUE', 'PARAM-VALUE'];

  it.each(forbidden)('never logs %s', (value) => {
    const { logger, lastLine } = createCapturingLogger();

    logger.error({ err: databaseError() }, 'query failed');

    expect(JSON.stringify(lastLine())).not.toContain(value);
  });

  it('keeps what is needed to debug: error code, constraint, and the parameterised query text', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.error({ err: databaseError() }, 'query failed');

    const line = JSON.stringify(lastLine());
    expect(line).toContain('23505');
    expect(line).toContain('"constraint":"k"');
    expect(line).toContain('insert into workers (passport) values ($1)');
  });

  it('drops the echo fields from the cause chain at every depth', () => {
    const { logger, lastLine } = createCapturingLogger();
    const inner = Object.assign(new Error('inner'), { detail: 'DETAIL-VALUE' });
    const outer = new Error('outer', { cause: new Error('middle', { cause: inner }) });

    logger.error({ err: outer }, 'x');

    expect(JSON.stringify(lastLine())).not.toContain('DETAIL-VALUE');
  });
});
