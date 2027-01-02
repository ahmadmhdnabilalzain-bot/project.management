import { LABOUR_WIDGET_COMPANIES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import type { PublishedHeadcount } from './headcount.read.js';
import { toLabourWidget } from './headcount.widget.js';

const idOf = (size: number) => `c0000000-0000-4000-8000-${String(size).padStart(12, '0')}`;

/** One company of each size from 5 up, smallest first. */
function countsOf(companies: number): PublishedHeadcount {
  const sizes = Array.from({ length: companies }, (_, index) => index + 5);
  return {
    day: '2026-03-12',
    asOf: '2026-03-12T04:00:00.000Z',
    total: { deployed: 0, onSiteNow: null, presentToday: null },
    companies: sizes.map((deployed) => ({
      organisationId: idOf(deployed),
      deployed,
      onSiteNow: null,
      presentToday: null,
      trades: [],
    })),
    others: null,
    incomplete: false,
    presenceIncomplete: false,
  };
}

const cardOf = (companies: number) => {
  const counts = countsOf(companies);
  return toLabourWidget(counts, {
    companies: new Map(
      counts.companies.map((company) => [
        company.organisationId,
        { nameEn: 'Synthetic Company', nameAr: null },
      ]),
    ),
    trades: new Map(),
  });
};

describe('the labour card', () => {
  it('shows the largest companies first and says when there are more', () => {
    const card = cardOf(LABOUR_WIDGET_COMPANIES + 1);

    const sizes = card.companies.map((company) => company.deployed);
    expect(sizes).toEqual(
      Array.from({ length: LABOUR_WIDGET_COMPANIES }, (_, index) => 25 - index),
    );
    expect(card.hasMore).toBe(true);
  });

  it('says nothing of more companies when all fit', () => {
    expect(cardOf(LABOUR_WIDGET_COMPANIES).hasMore).toBe(false);
  });
});
