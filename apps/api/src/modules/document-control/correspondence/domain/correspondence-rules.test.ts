import { describe, expect, it } from 'vitest';
import {
  actionsFor,
  isAcknowledgementLate,
  isReplyLate,
  mayReceiveInstruction,
  kindsOf,
  type CorrespondencePosition,
  type CorrespondenceRights,
} from './correspondence-rules.js';

const ALL: CorrespondenceRights = {
  mayEdit: true,
  maySend: true,
  mayAcknowledge: true,
  mayReply: true,
};
const writer: CorrespondenceRights = { ...ALL, mayAcknowledge: false, mayReply: false };
const recipient: CorrespondenceRights = { ...ALL, mayEdit: false, maySend: false };

const at = (
  state: CorrespondencePosition['state'],
  over: Partial<CorrespondencePosition> = {},
): CorrespondencePosition => ({ state, kind: 'letter', effectStated: false, ...over });

describe('what a company may do with a record', () => {
  it.each([
    ['draft', ['edit', 'send'], []],
    ['sent', ['void'], ['acknowledge', 'reply']],
    ['acknowledged', ['close'], ['reply']],
    ['replied', ['close'], ['reply']],
    ['closed', [], []],
    ['voided', [], []],
  ] as const)('%s', (state, ofWriter, ofRecipient) => {
    expect(actionsFor(at(state), writer)).toEqual(ofWriter);
    expect(actionsFor(at(state), recipient)).toEqual(ofRecipient);
  });

  it('asks the effect of an instruction once, after its receipt', () => {
    const instruction = { kind: 'engineer_instruction' } as const;

    expect(actionsFor(at('sent', instruction), recipient)).not.toContain('stateEffect');
    expect(actionsFor(at('acknowledged', instruction), recipient)).toContain('stateEffect');
    expect(actionsFor(at('replied', instruction), recipient)).toContain('stateEffect');
    expect(
      actionsFor(at('acknowledged', { ...instruction, effectStated: true }), recipient),
    ).not.toContain('stateEffect');
    expect(actionsFor(at('acknowledged'), recipient)).not.toContain('stateEffect');
  });

  it('closes an instruction only once its effect is stated', () => {
    const kind = 'architect_instruction';

    for (const state of ['acknowledged', 'replied'] as const) {
      expect(actionsFor(at(state, { kind }), writer)).not.toContain('close');
      expect(actionsFor(at(state, { kind, effectStated: true }), writer)).toContain('close');
    }
  });

  it('offers nothing to a company that only reads', () => {
    const reader = { mayEdit: false, maySend: false, mayAcknowledge: false, mayReply: false };

    expect(actionsFor(at('sent'), reader)).toEqual([]);
  });
});

describe('what is late', () => {
  // 20:30 UTC on 4 January is already 5 January in the UAE.
  const now = new Date('2027-01-04T20:30:00Z');

  it('is a receipt not confirmed by its day, by the calendar of the UAE', () => {
    expect(isAcknowledgementLate('sent', '2027-01-04', now)).toBe(true);
    expect(isAcknowledgementLate('sent', '2027-01-05', now)).toBe(false);
    expect(isAcknowledgementLate('acknowledged', '2027-01-04', now)).toBe(false);
    expect(isAcknowledgementLate('draft', null, now)).toBe(false);
  });

  it('is an answer not sent by the day asked', () => {
    expect(isReplyLate('sent', '2027-01-04', now)).toBe(true);
    expect(isReplyLate('acknowledged', '2027-01-04', now)).toBe(true);
    expect(isReplyLate('replied', '2027-01-04', now)).toBe(false);
    expect(isReplyLate('closed', '2027-01-04', now)).toBe(false);
    expect(isReplyLate('acknowledged', null, now)).toBe(false);
  });
});

describe('who instructs whom', () => {
  it('lets the consultants instruct and nobody else', () => {
    for (const party of ['pmc', 'lead_consultant', 'supervision_consultant', 'mep_consultant']) {
      expect(kindsOf([party]), party).toContain('engineer_instruction');
    }
    for (const party of ['developer', 'main_contractor', 'design_subconsultant']) {
      expect(kindsOf([party]), party).toEqual(['letter', 'memo']);
    }
  });

  it('lets a contractor be instructed and nobody else', () => {
    expect(mayReceiveInstruction(['main_contractor'])).toBe(true);
    expect(mayReceiveInstruction(['enabling_contractor'])).toBe(true);
    expect(mayReceiveInstruction(['developer'])).toBe(false);
    expect(mayReceiveInstruction(['lead_consultant'])).toBe(false);
  });
});
