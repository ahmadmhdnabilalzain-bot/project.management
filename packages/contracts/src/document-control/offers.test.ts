import { describe, expect, it } from 'vitest';
import { clauseReasonSchema, saveOfferSchema } from './offers.js';

const PRICE = 'AED 4,500';
const offer = {
  systemId: '0190c7a1-0000-7000-8000-000000000001',
  maker: 'Northwind Detection',
  values: [{ clause: '2.1', number: 90, unit: 'dB' }],
  certificates: [{ kind: 'civil_defence', number: 'CD-1182' }],
};
const withValue = (value: object) => ({ ...offer, values: [{ ...offer.values[0], ...value }] });

describe('the text of an offer', () => {
  it('is taken as it stands without an amount', () => {
    expect(saveOfferSchema.safeParse(offer).success).toBe(true);
  });

  it.each([
    ['maker', { ...offer, maker: PRICE }],
    ['model', { ...offer, model: PRICE }],
    ['origin', { ...offer, origin: PRICE }],
    ['supplier', { ...offer, supplierName: PRICE }],
    ['clause', withValue({ clause: PRICE })],
    ['unit', withValue({ unit: PRICE })],
    ['stated text', withValue({ text: PRICE })],
    ['standard', withValue({ standards: [PRICE] })],
    ['certificate number', { ...offer, certificates: [{ kind: 'other', number: PRICE }] }],
  ])('holds no amount in the %s', (_, candidate) => {
    expect(saveOfferSchema.safeParse(candidate).success).toBe(false);
  });

  it('holds no amount in the reason of an approval', () => {
    expect(clauseReasonSchema.safeParse({ clause: '2.1', reason: PRICE }).success).toBe(false);
    expect(clauseReasonSchema.safeParse({ clause: PRICE, reason: 'Agreed.' }).success).toBe(false);
  });
});
