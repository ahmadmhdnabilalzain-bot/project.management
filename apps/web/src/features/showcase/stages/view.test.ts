import { partyTypeSchema } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import bids from 'demo-seed:09-provisional-tender-and-variations.yaml';
import raw from './data/stages.yaml';
import { resolveSeed } from '../seed';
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
