import { describe, expect, it } from 'vitest';
import {
  RECORD_GRANT_REASONS,
  RecordGrantError,
  SQLSTATE_REASONS,
  toRecordGrantError,
} from './record-grant.errors.js';

/** What Drizzle throws: its own error with the driver's Postgres error as `cause`. */
const drizzleError = (code: string) =>
  Object.assign(new Error('Failed query'), { cause: Object.assign(new Error('pg'), { code }) });

describe('toRecordGrantError', () => {
  it.each([
    ['GR001', 'INTERNAL_ERROR', 500],
    ['GR002', 'INTERNAL_ERROR', 500],
    ['GR003', 'INTERNAL_ERROR', 500],
    ['GR004', 'NOT_FOUND', 404],
    ['GR005', 'FORBIDDEN', 403],
    ['GR006', 'REFERENCE_INVALID', 422],
    ['GR007', 'GRANT_ROLE_CONFLICT', 422],
    ['GR008', 'LAST_ORIGINATOR', 422],
    ['GR009', 'INTERNAL_ERROR', 500],
    ['GR010', 'INTERNAL_ERROR', 500],
    ['GR011', 'INTERNAL_ERROR', 500],
    ['GR012', 'RECORD_ONLY_PARTICIPANT', 422],
    ['GR013', 'INTERNAL_ERROR', 500],
    ['GR014', 'FORBIDDEN', 403],
    ['GR018', 'REFERENCE_INVALID', 422],
    ['GR019', 'FORBIDDEN', 403],
    ['GR020', 'REFERENCE_INVALID', 422],
    ['GR021', 'INTERNAL_ERROR', 500],
    ['GR022', 'RECORDS_TO_HAND_OVER', 409],
  ])('maps SQLSTATE %s to %s (%i)', (state, code, status) => {
    const mapped = toRecordGrantError(drizzleError(state));

    expect(mapped).toBeInstanceOf(RecordGrantError);
    expect(mapped).toMatchObject({ code, status });
  });

  it('keeps the database error as the cause, for the log, and never in the message', () => {
    const original = drizzleError('GR005');

    const mapped = toRecordGrantError(original);

    expect(mapped?.cause).toBe(original);
    expect(mapped?.message).not.toMatch(/GR005|record_party_grant|pm_grants/);
  });

  it('returns undefined for an error that is not one of the grant functions', () => {
    expect(toRecordGrantError(drizzleError('23505'))).toBeUndefined();
    expect(toRecordGrantError(new Error('plain'))).toBeUndefined();
    expect(toRecordGrantError('text')).toBeUndefined();
    expect(toRecordGrantError(undefined)).toBeUndefined();
  });

  it('knows every reason exactly once, so no SQLSTATE of the migration is unmapped', () => {
    const mapped = Object.values(SQLSTATE_REASONS).sort();

    expect(mapped).toEqual(Object.values(RECORD_GRANT_REASONS).sort());
    expect(Object.keys(SQLSTATE_REASONS)).toEqual(
      // GR015 belongs to the removal of a party, which is not a call of this service.
      [...Array.from({ length: 22 }, (_, index) => index + 1).filter((n) => n !== 15)].map(
        (n) => `GR${String(n).padStart(3, '0')}`,
      ),
    );
  });
});
