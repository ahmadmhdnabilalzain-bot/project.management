import type { MakerStanding } from '@pm/spec-compare';
import { describe, expect, it } from 'vitest';
import { offerWarnings, type WarnedOffer } from './warnings.js';

const certificate = (expiresOn: string | null) => ({ kind: 'civil_defence' as const, expiresOn });

const offer = (given: Partial<WarnedOffer> = {}): WarnedOffer => ({
  clauses: [
    { clause: '1', mandatory: true },
    { clause: '2', mandatory: false },
  ],
  result: {
    clauses: [
      { clause: '1', verdict: 'complies' },
      { clause: '2', verdict: 'missing' },
    ],
    maker: 'listed',
  },
  required: [{ kind: 'civil_defence' }],
  offered: [certificate(null)],
  asOf: '2027-03-10',
  ...given,
});

const verdict = (v: 'missing' | 'deviates', maker: MakerStanding = 'listed') => ({
  clauses: [{ clause: '1', verdict: v }],
  maker,
});

describe('what an offer is warned of before it is sent', () => {
  it('says nothing of a whole offer, nor of an optional clause left out', () => {
    expect(offerWarnings(offer())).toEqual([]);
  });

  it('names a mandatory clause that is missing, and not one that deviates', () => {
    expect(offerWarnings(offer({ result: verdict('missing') }))).toEqual([
      { kind: 'mandatory_missing', clause: '1' },
    ]);
    expect(offerWarnings(offer({ result: verdict('deviates') }))).toEqual([]);
  });

  it.each([
    ['not_listed', [{ kind: 'maker_not_listed' }]],
    ['not_stated', [{ kind: 'maker_not_listed' }]],
    ['equal_proposed', [{ kind: 'maker_not_listed' }]],
  ] as const)('warns of a maker that is %s', (maker, expected) => {
    const result = { ...offer().result, maker };
    expect(offerWarnings(offer({ result }))).toEqual(expected);
  });

  it('names a required certificate that is not attached', () => {
    expect(offerWarnings(offer({ offered: [] }))).toEqual([
      { kind: 'certificate_missing', certificate: 'civil_defence' },
    ]);
  });

  it('calls a certificate expired after its last day, unless another still holds', () => {
    expect(offerWarnings(offer({ offered: [certificate('2027-03-10')] }))).toEqual([]);
    expect(offerWarnings(offer({ offered: [certificate('2027-03-09')] }))).toEqual([
      { kind: 'certificate_expired', certificate: 'civil_defence' },
    ]);
    expect(
      offerWarnings(offer({ offered: [certificate('2027-03-09'), certificate('2027-04-01')] })),
    ).toEqual([]);
  });
});
