import { describe, expect, it } from 'vitest';
import { noticesFor, type LeftBehind } from './removal-notices.js';

const NOTHING_LEFT: LeftBehind = {
  namedLater: 0,
  openBlockers: 0,
  rfisAwaitingAnswer: 0,
  openInspections: 0,
};

const said = (code: string, recordTypes: readonly string[], left = NOTHING_LEFT): string =>
  noticesFor(recordTypes, left).find((notice) => notice.code === code)?.message ?? '';

describe('what a host is told before it hands records over', () => {
  it('says that the receiver takes the place of the company, and gets what joiners get', () => {
    const message = said('EVERYTHING_MOVES', ['submittal']);

    expect(message).toContain('it can revise, send, publish and close them');
    expect(message).toContain('companies that join later are given them');
  });

  it.each(['drawing_revision', 'submittal'])('says nothing is read-only of a %s', (recordType) => {
    expect(noticesFor([recordType], NOTHING_LEFT).map((notice) => notice.code)).toEqual([
      'EVERYTHING_MOVES',
    ]);
  });

  it('says what stays behind on a request for information', () => {
    const message = said('RFIS_LIMITS', ['rfi_answer']);

    expect(message).toContain('the answers of a company that has left');
    expect(message).toContain('nobody can close it');
    expect(message).toContain('was not part of a question cannot open the files of its answer');
  });

  it('says that companies which join later are not given payment claims', () => {
    expect(said('CLAIMS_WITHOUT_AMOUNT', ['payment_claim'])).toContain(
      'companies that join later will not be given them',
    );
  });

  it('does not promise that a returned inspection can still be decided', () => {
    expect(said('OPEN_INSPECTIONS', [], { ...NOTHING_LEFT, openInspections: 2 })).toContain(
      'one that was returned cannot go on',
    );
  });

  it('asks for the reassignment of open blockers only', () => {
    expect(said('OPEN_BLOCKERS', [], { ...NOTHING_LEFT, openBlockers: 2 })).toContain(
      'a resolved one only waits to be closed',
    );
  });
});
