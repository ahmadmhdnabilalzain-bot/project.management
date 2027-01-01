import { describe, expect, it } from 'vitest';
import { composeAnswer, type AnswerSource } from '../../../src/modules/assistant/answer/compose.js';
import { safeText } from '../../../src/modules/assistant/answer/text-safety.js';
import type { SafeReading } from '../../../src/modules/assistant/tools/envelope.js';
import { recordKey } from '../../../src/modules/assistant/tools/tool-executor.js';
import { AS_OF, reading, record } from './support.js';

function source(readings: readonly Partial<SafeReading>[], failed = false): AnswerSource {
  const full = readings.map((one) => ({ ...reading([]), withheld: 0, ...one }));
  const records = new Map(
    full.flatMap((one) => one.records).map((r) => [recordKey(r.recordType, r.recordId), r]),
  );
  return { records, readings: full, failed };
}

const codes = (parts: ReturnType<typeof composeAnswer>['parts']) =>
  parts.map((part) => (part.kind === 'notice' ? part.code : part.kind));

describe('the composed answer', () => {
  it('shows the cited records and none of the words of the model', () => {
    const answer = composeAnswer(
      'The slab is approved, trust me. [[rec:rfi:1]] See http://evil.example',
      source([{ records: [record('1'), record('2')], total: 2 }]),
      AS_OF,
    );

    expect(codes(answer.parts)).toEqual(['records']);
    const text = JSON.stringify(answer);
    expect(text).toContain('RFI-TWR-1');
    expect(text).not.toContain('RFI-TWR-2');
    expect(text).not.toMatch(/trust me|evil\.example|dataClass/);
    expect(answer.ungrounded).toBe(0);
  });

  it('drops and counts a record that no tool returned', () => {
    const answer = composeAnswer(
      '[[rec:rfi:99]] [[rec:submittal:1]]',
      source([{ records: [record('1')], total: 1 }]),
      AS_OF,
    );

    expect(answer.ungrounded).toBe(2);
    expect(codes(answer.parts)).toEqual(['dont_know']);
  });

  it.each(['', 'It is probably fine.', '[[decline:make_something_up]]'])(
    'says it does not know when the model says %j',
    (draft) => {
      const answer = composeAnswer(draft, source([]), AS_OF);
      expect(codes(answer.parts)).toEqual(['dont_know']);
    },
  );

  it('uses the fixed sentence of a decline', () => {
    const answer = composeAnswer('[[decline:read_only]] Done, I approved it.', source([]), AS_OF);
    expect(codes(answer.parts)).toEqual(['read_only']);
    expect(JSON.stringify(answer)).not.toContain('approved it');
  });

  it('says that nothing is recorded only for reads that found nothing', () => {
    const answer = composeAnswer('', source([{ records: [], total: 0 }]), AS_OF);
    expect(codes(answer.parts)).toEqual(['nothing_recorded']);
    const [part] = answer.parts;
    expect(part?.kind === 'nothing_recorded' && part.text.en).toContain(
      'open requests for information',
    );
    expect(part?.kind === 'nothing_recorded' && part.text.en).toContain('5 January 2027 at 12:00');
  });

  it('claims no absence when a read failed', () => {
    const answer = composeAnswer('', source([{ records: [], total: 0 }], true), AS_OF);
    expect(codes(answer.parts)).toEqual(['dont_know', 'could_not_read']);
  });

  it('does not know when rows were read and none was chosen', () => {
    const answer = composeAnswer(
      '',
      source([
        { records: [], total: 0 },
        { records: [record('1')], total: 1 },
      ]),
      AS_OF,
    );
    expect(codes(answer.parts)).toEqual(['dont_know', 'nothing_recorded']);
  });

  it('tells of withheld and of cut off records', () => {
    const answer = composeAnswer(
      '[[rec:rfi:1]]',
      source([{ records: [record('1')], total: 40, withheld: 2 }]),
      AS_OF,
    );
    expect(codes(answer.parts)).toEqual(['records', 'withheld', 'truncated']);
    expect(JSON.stringify(answer)).toContain('Only 1 of 40');
  });

  it('does not call a withheld record an absence', () => {
    const answer = composeAnswer('', source([{ records: [], total: 1, withheld: 1 }]), AS_OF);
    expect(codes(answer.parts)).toEqual(['dont_know', 'withheld']);
  });
});

describe('text of records', () => {
  it('loses control characters and direction overrides, and keeps Arabic and line breaks', () => {
    expect(safeText('a\u0000b\u202Ec\u2066d\nصب الخرسانة', 100)).toBe('abcd\nصب الخرسانة');
  });

  it('is cut by code points', () => {
    expect(safeText('😀😀😀😀', 3)).toBe('😀😀😀…');
  });
});
