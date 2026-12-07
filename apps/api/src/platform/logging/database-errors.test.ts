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

  describe('value-bearing SQLSTATE classes 22 and 23', () => {
    const pgError = (code: string, message: string, extra: Record<string, unknown> = {}): Error =>
      Object.assign(new Error(message), { code, severity: 'ERROR', ...extra });

    it.each([
      ['uuid syntax', '22P02', 'invalid input syntax for type uuid: "IBAN-AE0703312345"'],
      ['enum value', '22P02', 'invalid input value for enum worker_status: "PASSPORT-X123"'],
      ['date out of range', '22008', 'date/time field value out of range: "WAGE-2026-13-45"'],
      ['malformed array', '22P02', 'malformed array literal: "{IBAN-AE07,"'],
      ['numeric overflow', '22003', 'value "WAGE-99999999999" is out of range for type integer'],
      ['check violation', '23514', 'new row for relation "workers" violates check constraint "c"'],
    ])('replaces the message for %s with a value-free form', (_shape, code, message) => {
      const { logger, lastLine } = createCapturingLogger();
      const error = pgError(code, message, { table: 'workers', column: 'passport' });

      logger.error({ err: error }, 'query failed');

      const line = JSON.stringify(lastLine());
      for (const value of ['IBAN-AE07', 'PASSPORT-X123', 'WAGE-']) {
        expect(line).not.toContain(value);
      }
      expect((lastLine()['err'] as { message: string }).message).toBe(
        `Database error ${code} (table "workers", column "passport")`,
      );
    });

    it('cuts the stack to its frames, replacing the repeated message', () => {
      const { logger, lastLine } = createCapturingLogger();
      const error = pgError('22P02', 'invalid input syntax for type uuid: "IBAN-AE0703312345"');

      logger.error({ err: error }, 'x');

      const { stack } = lastLine()['err'] as { stack: string };
      expect(stack).not.toContain('IBAN-AE07');
      expect(stack.split('\n')[0]).toContain('Database error 22P02');
      expect(stack).toContain('\n    at ');
    });

    it('applies the same replacement to a value-bearing error inside a cause chain', () => {
      const { logger, lastLine } = createCapturingLogger();
      const inner = pgError('22P02', 'invalid input syntax for type uuid: "IBAN-AE0703312345"');
      const outer = new Error('Failed query: select $1::uuid', { cause: inner });

      logger.error({ err: outer }, 'x');

      expect(JSON.stringify(lastLine())).not.toContain('IBAN-AE07');
    });

    it('keeps the message of an error outside those classes', () => {
      const { logger, lastLine } = createCapturingLogger();

      logger.error({ err: pgError('42703', 'column "wage_enc" does not exist') }, 'x');

      expect((lastLine()['err'] as { message: string }).message).toBe(
        'column "wage_enc" does not exist',
      );
    });
  });

  describe('error fields are an allowlist', () => {
    it.each([
      ['values'],
      ['row'],
      ['Detail'],
      ['DETAIL'],
      ['rowData'],
      ['internalPosition'],
      ['file'],
    ])('drops the unlisted property %s', (property) => {
      const { logger, lastLine } = createCapturingLogger();
      const error = Object.assign(new Error('boom'), { [property]: 'LEAK-VALUE' });

      logger.error({ err: error }, 'x');

      expect(JSON.stringify(lastLine())).not.toContain('LEAK-VALUE');
    });

    it('drops a nested data.detail', () => {
      const { logger, lastLine } = createCapturingLogger();
      const error = Object.assign(new Error('boom'), { data: { detail: 'LEAK-VALUE' } });

      logger.error({ err: error }, 'x');

      expect(JSON.stringify(lastLine())).not.toContain('LEAK-VALUE');
    });

    it('keeps the debugging fields on the allowlist', () => {
      const { logger, lastLine } = createCapturingLogger();
      const error = Object.assign(new Error('boom'), {
        code: '42P01',
        severity: 'ERROR',
        constraint: 'k',
        table: 't',
        column: 'c',
        schema: 'public',
        routine: 'parserOpenTable',
        query: 'select 1',
      });

      logger.error({ err: error }, 'x');

      expect(lastLine()['err']).toMatchObject({
        code: '42P01',
        severity: 'ERROR',
        constraint: 'k',
        table: 't',
        column: 'c',
        schema: 'public',
        routine: 'parserOpenTable',
        query: 'select 1',
      });
    });
  });

  it('cuts every params block in a message and stack, not only the first', () => {
    const { logger, lastLine } = createCapturingLogger();
    // Two blocks separated by stack frames, so the second is not swallowed by cutting the first.
    const error = new Error(
      'Failed query: a\nparams: FIRST-VALUE\n    at one\nFailed query: b\nparams: SECOND-VALUE\n    at two',
    );

    logger.error({ err: error }, 'x');

    const line = JSON.stringify(lastLine());
    expect(line).not.toContain('FIRST-VALUE');
    expect(line).not.toContain('SECOND-VALUE');
  });
});
