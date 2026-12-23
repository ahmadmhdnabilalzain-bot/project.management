import { describe, expect, it } from 'vitest';
import type { Delivery, LongLead, Material, StockLine } from './model';
import { daysOfCover, delayDays, priceFor, seesRecordsOf, visibleMaterials } from './rules';

const material = (status: Material['status']) => ({ id: status, status }) as Material;
const all = (
  ['approved', 'approved_with_comments', 'superseded', 'rejected', 'in_review'] as const
).map(material);

const client = { companyId: 'dev-cedar-plateau', side: 'client' } as const;
const consultant = { companyId: 'lead-alder-finch', side: 'consultant' } as const;
const buyer = { companyId: 'gc-ironbark', side: 'contractor' } as const;
const otherContractor = { companyId: 'mep-palmcool', side: 'contractor' } as const;
const delivery = { buyer_company: 'gc-ironbark', unit_price_aed: 68 } as Delivery;

describe('who sees which material', () => {
  it('shows the client side only what was approved, the replaced ones included', () => {
    expect(visibleMaterials(all, client).map((m) => m.id)).toEqual([
      'approved',
      'approved_with_comments',
      'superseded',
    ]);
  });

  it('shows consultants and contractors everything', () => {
    expect(visibleMaterials(all, consultant)).toHaveLength(all.length);
    expect(visibleMaterials(all, buyer)).toHaveLength(all.length);
  });
});

describe('money', () => {
  it('is shown to the company that buys and to nobody else', () => {
    expect(priceFor(delivery, buyer)).toBe(68);
    expect(priceFor(delivery, client)).toBeUndefined();
    expect(priceFor(delivery, consultant)).toBeUndefined();
    expect(priceFor(delivery, otherContractor)).toBeUndefined();
  });
});

describe('deliveries and stock', () => {
  it('are a contractor’s own, and all of them for the client side and consultants', () => {
    expect(seesRecordsOf('gc-ironbark', buyer)).toBe(true);
    expect(seesRecordsOf('gc-ironbark', otherContractor)).toBe(false);
    expect(seesRecordsOf('gc-ironbark', client)).toBe(true);
    expect(seesRecordsOf('gc-ironbark', consultant)).toBe(true);
  });

  it.each([
    [{ on_hand: 100, used_per_week: 100 }, 7],
    [{ on_hand: 0, used_per_week: 50 }, 0],
    [{ on_hand: 500, used_per_week: 0 }, undefined],
  ])('covers the days the stock lasts: %o', (line, expected) => {
    expect(daysOfCover(line as StockLine)).toBe(expected);
  });
});

describe('a long-lead item', () => {
  const item = (due: number, needed: number) =>
    ({
      needed_day: needed,
      stages: [{ key: 'due_on_site', day: due, done: false }],
    }) as unknown as LongLead;

  it('is late by the days it arrives after it is needed, and never early by a negative count', () => {
    expect(delayDays(item(38, 31))).toBe(7);
    expect(delayDays(item(20, 31))).toBe(0);
  });
});
