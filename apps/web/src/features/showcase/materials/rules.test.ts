import documents from 'demo-seed:03-documents-submittals-rfis.yaml';
import { describe, expect, it } from 'vitest';
import materialsFile from './data/materials.yaml';
import { type MaterialStatus, submittalsFileSchema } from './model';
import {
  mayOpenSubmittal,
  daysOfCover,
  delayDays,
  deliveryState,
  priceFor,
  seesRecordsOf,
  visibleMaterials,
  statusOf,
  workingDay,
} from './rules';

const all = (
  ['approved', 'approved_with_comments', 'revise', 'rejected', 'in_review'] as const
).map((status: MaterialStatus) => ({ status }) as Parameters<typeof visibleMaterials>[0][number]);

const client = { companyId: 'dev-cedar-plateau', side: 'client' } as const;
const consultant = { companyId: 'lead-alder-finch', side: 'consultant' } as const;
const buyer = { companyId: 'gc-ironbark', side: 'contractor' } as const;
const otherContractor = { companyId: 'mep-palmcool', side: 'contractor' } as const;
const delivery = { buyer_company: 'gc-ironbark', unit_price_aed: 68 };

describe('who sees which material', () => {
  it('shows the client side only what was approved', () => {
    expect(visibleMaterials(all, client).map((m) => m.status)).toEqual([
      'approved',
      'approved_with_comments',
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
    expect(seesRecordsOf('gc-ironbark', { side: 'other', companyId: undefined })).toBe(false);
  });

  it.each([
    [{ on_hand: 100, used_per_week: 100 }, 7],
    [{ on_hand: 0, used_per_week: 50 }, 0],
    [{ on_hand: 500, used_per_week: 0 }, undefined],
  ])('covers the days the stock lasts: %o', (line, expected) => {
    expect(daysOfCover(line)).toBe(expected);
  });

  it('calls a delivery late only when it has not come and its day has passed', () => {
    expect(deliveryState({ inspection: null, due_day: -1 })).toBe('late');
    expect(deliveryState({ inspection: null, due_day: 0 })).toBe('expected');
    expect(deliveryState({ inspection: 'refused', due_day: -9 })).toBe('refused');
  });
});

describe('a long-lead item', () => {
  const item = (day: number) =>
    ({ needed_day: 31, stages: [{ key: 'due_on_site', day }] }) as const;

  it('is late by the days it arrives after it is needed, and never early by a negative count', () => {
    expect(delayDays(item(38))).toBe(7);
    expect(delayDays(item(20))).toBe(0);
  });
});

describe('the state of a material', () => {
  it.each([
    [undefined, 'to_be_submitted'],
    [{ status: 'draft', review_code: null }, 'to_be_submitted'],
    [{ status: 'closed_approved', review_code: 'A' }, 'approved'],
    [{ status: 'review_b', review_code: 'B' }, 'approved_with_comments'],
    [{ status: 'review_c', review_code: 'C' }, 'revise'],
    [{ status: 'review_d', review_code: 'D' }, 'rejected'],
    [{ status: 'returned_incomplete', review_code: null }, 'returned'],
    [{ status: 'submitted', review_code: null }, 'in_review'],
  ] as const)('follows its submittal: %o', (submittal, expected) => {
    expect(statusOf(submittal)).toBe(expected);
  });
});

describe('a delivery day', () => {
  it.each([
    ['2026-12-27', false, '2026-12-28'],
    ['2026-12-27', true, '2026-12-26'],
    ['2027-01-01', false, '2027-01-02'],
    ['2027-01-01', true, '2026-12-31'],
    ['2026-12-24', false, '2026-12-24'],
  ])('is never a Sunday or 1 January: %s', (day, isPast, expected) => {
    expect(workingDay(day, isPast)).toBe(expected);
  });
});

describe('the way from a material to its submittal', () => {
  const submittals = new Map(
    submittalsFileSchema.parse(documents).submittals.map((each) => [each.id, each]),
  );
  const { materials } = materialsFile as {
    materials: { id: string; submittal: string | null; responsible_company: string }[];
  };
  const withContractor = ['draft', 'submitted', 'contractor_check', 'returned_incomplete'];

  it.each([
    { side: 'client', companyId: 'dev-cedar-plateau' },
    { side: 'consultant', companyId: 'lead-alder-finch' },
    { side: 'contractor', companyId: 'gc-ironbark' },
  ] as const)('is_a_link_for_the_$side_only_where_the_register_holds_it', (viewer) => {
    let plain = 0;
    for (const material of materials) {
      const submittal = submittals.get(material.submittal ?? '');
      if (!submittal) continue;
      const stillOut =
        withContractor.includes(submittal.status) &&
        material.responsible_company !== viewer.companyId;
      expect(mayOpenSubmittal(material, submittal, viewer), material.id).toBe(!stillOut);
      plain += stillOut ? 1 : 0;
    }
    expect(plain).toBeGreaterThan(0);
  });
});
