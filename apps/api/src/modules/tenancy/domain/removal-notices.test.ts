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
  it.each([
    ['DRAWINGS_NOT_MANAGED', 'drawing_revision'],
    ['SUBMITTALS_READ_ONLY', 'submittal'],
    ['RFIS_READ_ONLY', 'rfi'],
    ['CLAIMS_WITHOUT_AMOUNT', 'payment_claim'],
  ])('%s says that companies which join later are not given them', (code, recordType) => {
    expect(said(code, [recordType])).toContain('companies that join later will not be given them');
  });

  it('says that the files of an answer stay closed to a company outside the question', () => {
    expect(said('RFIS_READ_ONLY', ['rfi_answer'])).toContain(
      'was not part of a question cannot open the files of its answer',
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
