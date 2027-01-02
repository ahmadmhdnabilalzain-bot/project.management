import { describe, expect, it } from 'vitest';
import { autoKeyOf, openedHandOff, PURPOSE_OF, returnHandOffs } from './hand-off.js';

const MAIN = 'main-contractor';
const CONSULTANT = 'consultant';
const DIRECT = 'direct-contractor';

describe('a step that opens', () => {
  it.each([
    ['the first step in another company is a submission', null, CONSULTANT, 'submit', MAIN],
    ['a later step in another company is a forward', MAIN, CONSULTANT, 'forward', MAIN],
    ['a later step back with the submitter is a return', CONSULTANT, MAIN, 'return', CONSULTANT],
  ] as const)('%s', (_, previousStepOrgId, openedOrgId, trigger, from) => {
    const handOff = openedHandOff({ submitterOrgId: MAIN, previousStepOrgId, openedOrgId });

    expect(handOff).toEqual({ trigger, fromOrgId: from, toOrgId: openedOrgId });
  });

  it.each([
    ['the submitter checks its own work first', null, MAIN],
    ['two steps in a row are one company’s', CONSULTANT, CONSULTANT],
  ] as const)('sends nothing when %s', (_, previousStepOrgId, openedOrgId) => {
    expect(openedHandOff({ submitterOrgId: MAIN, previousStepOrgId, openedOrgId })).toBeNull();
  });
});

describe('a decision that sends the document back', () => {
  const to = (submitterOrgId: string, senderOrgId: string, decidingOrgId: string) =>
    returnHandOffs({ submitterOrgId, senderOrgId, decidingOrgId }).map((h) => h.toOrgId);

  it('goes to the sender, once when the sender is the submitter', () => {
    expect(
      returnHandOffs({ submitterOrgId: MAIN, senderOrgId: MAIN, decidingOrgId: CONSULTANT }),
    ).toEqual([{ trigger: 'return', fromOrgId: CONSULTANT, toOrgId: MAIN }]);
  });

  it('goes to the sender and to a submitter that is another company', () => {
    expect(to(DIRECT, MAIN, CONSULTANT)).toEqual([MAIN, DIRECT]);
  });

  it('sends nothing inside one company', () => {
    expect(to(MAIN, MAIN, MAIN)).toEqual([]);
  });
});

describe('the key of an automatic transmittal', () => {
  const key = {
    trigger: 'forward',
    subjectId: 'revision',
    cycle: 2,
    stepRef: 'step',
    recipientOrgId: CONSULTANT,
  } as const;

  it('names the hand-off, so that the same one is never sent twice', () => {
    expect(autoKeyOf(key)).toBe('forward:revision:2:step:consultant');
  });

  it('differs between two cycles of one step', () => {
    expect(autoKeyOf({ ...key, cycle: 3 })).not.toBe(autoKeyOf(key));
  });
});

describe('the purpose of an automatic transmittal', () => {
  it('asks for approval on the way out and informs on the way back', () => {
    expect(PURPOSE_OF).toEqual({
      submit: 'for_approval',
      forward: 'for_approval',
      return: 'for_information',
      issue_for_construction: 'for_construction',
    });
  });
});
