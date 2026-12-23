import { partyTypeSchema } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import bids from 'demo-seed:09-provisional-tender-and-variations.yaml';
import raw from './data/stages.yaml';
import { dayFrom, resolveSeed } from '../seed';
import { viewerFor, type Viewer } from '../viewer';
import { decisionsOf } from './decisions';
import { bidsSchema, stagesSchema } from './model';
import { viewOf } from './view';

const read = (data: unknown) => resolveSeed(data, '2026-12-24', (day) => day);
const data = stagesSchema.parse(read(raw));
const { tender } = bidsSchema.parse(read(bids)).provisional_tender;
const who = (partyType: string, company?: string): Viewer => {
  const viewer = viewerFor(partyType, company);
  if (!viewer) throw new Error(partyType);
  return viewer;
};
/** Every figure and name a losing bid could be recognised by. */
const OTHERS = ['Dunemark', 'Wrenmoor', '88700000', '81900000'];
const WINNING = '84000000';

const EVALUATORS = ['developer', 'pmc', 'cost_consultant', 'lead_consultant'];

describe('the bids and their prices', () => {
  it.each(EVALUATORS)('are_given_to_the_%s', (partyType) => {
    const view = viewOf(data, tender, who(partyType));

    expect(view.access).toBe('evaluation');
    for (const word of [...OTHERS, WINNING]) expect(JSON.stringify(view)).toContain(word);
  });

  it('give_the_winner_its_own_price_and_the_contract_set_and_no_other_bid', () => {
    const view = viewOf(data, tender, who('main_contractor', 'Ironbark Contracting LLC'));

    expect(view.access).toBe('awarded');
    expect(view.tender.award.price).toBe(84000000);
    expect(view.tender.evaluation).toBeNull();
    expect(view.contractSet).not.toEqual([]);
    expect(view.estimate).toBeNull();
    for (const word of OTHERS) expect(JSON.stringify(view)).not.toContain(word);
  });

  it.each(
    partyTypeSchema.options.filter(
      (partyType) => !EVALUATORS.includes(partyType) && partyType !== 'main_contractor',
    ),
  )('tell_the_%s_only_who_was_appointed', (partyType) => {
    const viewer = viewerFor(partyType, undefined);
    if (!viewer) return;
    const view = viewOf(data, tender, viewer);

    expect(view.access).toBe('outcome');
    expect(view.tender.award.price).toBeNull();
    expect(view.contractSet).toEqual([]);
    const text = JSON.stringify(view);
    for (const word of [...OTHERS, WINNING]) expect(text).not.toContain(word);
  });

  it('tell_another_contractor_only_who_was_appointed', () => {
    const view = viewOf(data, tender, who('main_contractor', 'Palmcool Building Services LLC'));

    expect(view.access).toBe('outcome');
    const text = JSON.stringify(view);
    for (const word of [...OTHERS, WINNING]) expect(text).not.toContain(word);
  });
});

describe('the list of what was fixed', () => {
  const rows = (partyType: string, company?: string) =>
    decisionsOf(viewOf(data, tender, who(partyType, company))).map((each) => each.id);

  it('has_the_estimate_and_the_recommendation_for_the_developer', () => {
    expect(rows('developer')).toEqual(expect.arrayContaining(['estimate', 'recommendation']));
  });

  it('has_neither_for_the_contractor', () => {
    const shown = rows('main_contractor', 'Ironbark Contracting LLC');

    expect(shown).toContain('contractSet');
    expect(shown).not.toContain('estimate');
    expect(shown).not.toContain('recommendation');
  });

  it('dates_every_line_but_what_is_still_to_come', () => {
    const undated = decisionsOf(viewOf(data, tender, who('developer'))).filter(
      (each) => !each.date,
    );

    expect(undated.map((each) => each.id)).toEqual(['completion']);
  });
});

describe('the figures of the comparison', () => {
  it.each(tender.bidders)('add_up_for_$name', (bid) => {
    const price = data.tender.bill.reduce((sum, line) => sum + (line.prices[bid.id] ?? 0), 0);
    const score = data.tender.criteria.reduce((sum, each) => sum + (each.scores[bid.id] ?? 0), 0);

    expect(price).toBe(bid.price_aed);
    expect(score).toBe(bid.technical_score);
  });

  it('open_the_bids_after_the_deadline', () => {
    expect(data.tender.opening.date > tender.bid_deadline_date).toBe(true);
  });
});

describe('the facts of the tower', () => {
  it('counts_its_flats_as_eight_on_each_of_ten_floors', () => {
    expect(JSON.stringify(data.design)).toContain('80 apartments');
    expect(JSON.stringify(data)).not.toMatch(/140 |unitised/i);
  });

  it('dates_the_works_as_the_programme_does', () => {
    const days = data.construction.map((each) => each.date);

    expect(days).toContain(dayFrom('2026-12-24', -185));
    expect(days).toContain(dayFrom('2026-12-24', -36));
  });

  // A demo is shown on any day: a week of todays, and the turn of the year.
  it.each(['2026-12-21', '2026-12-24', '2026-12-26', '2026-12-27', '2027-03-15', '2027-12-31'])(
    'has_nothing_on_a_day_off_when_today_is_%s',
    (today) => {
      const at = (value: unknown) => resolveSeed(value, today, (day) => day);
      const shown = stagesSchema.parse(at(raw));
      const run = bidsSchema.parse(at(bids)).provisional_tender.tender;
      const office = [
        ...shown.design.map((each) => each.date),
        ...shown.tender.clarifications.map((each) => each.date),
        shown.tender.opening.date,
        shown.estimate.date,
        run.issued_date,
        run.bid_deadline_date,
        run.bids_opened_date,
        run.recommendation.date,
        run.owner_decision.date,
        run.award.date,
        ...run.addenda.map((each) => each.date),
      ];
      const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

      for (const date of office) {
        expect([0, 6], date).not.toContain(weekday(date));
        expect(date.endsWith('01-01'), date).toBe(false);
      }
      // The site works on Saturdays.
      for (const { date } of shown.construction) {
        expect(weekday(date), date).not.toBe(0);
        expect(date.endsWith('01-01'), date).toBe(false);
      }
      expect(run.bids_opened_date > run.bid_deadline_date).toBe(true);
    },
  );
});
