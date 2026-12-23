import { partyTypeSchema } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import seed from 'demo-seed:09-provisional-tender-and-variations.yaml';
import { dayFrom, resolveSeed, uaeToday } from '../seed';
import { viewerFor, type Viewer } from '../viewer';
import estimateFile from './data/tender-estimate.yaml';
import evaluationFile from './data/tender-evaluation.yaml';
import priceFile from './data/tender-price.yaml';
import raw from './data/stages.yaml';
import { decisionsOf } from './decisions';
import { estimateSchema, evaluationSchema, priceSchema, stagesSchema } from './model';
import { filesFor, viewOf } from './view';

const read = (data: unknown, today = '2026-12-24') => resolveSeed(data, today, (day) => day);
const data = stagesSchema.parse(read(raw));
const guarded = {
  price: priceSchema.parse(read(priceFile)).price_aed,
  evaluation: evaluationSchema.parse(read(evaluationFile)),
  estimate: estimateSchema.parse(read(estimateFile)),
};
const who = (partyType: string, company?: string): Viewer => {
  const viewer = viewerFor(partyType, company);
  if (!viewer) throw new Error(partyType);
  return viewer;
};
const winner = () => who('main_contractor', 'Ironbark Contracting LLC');
/** Every figure and name a losing bid could be recognised by. */
const OTHERS = ['Dunemark', 'Wrenmoor', '88700000'];
const WINNING = '84000000';
const EVALUATORS = ['developer', 'pmc', 'cost_consultant', 'lead_consultant'];
const OTHER_PARTIES = partyTypeSchema.options.filter(
  (partyType) => !EVALUATORS.includes(partyType) && partyType !== 'main_contractor',
);

describe('the bids and their prices', () => {
  it.each(EVALUATORS)('are_given_to_the_%s', (partyType) => {
    const view = viewOf(data, who(partyType), guarded);

    expect(view.access).toBe('evaluation');
    for (const word of [...OTHERS, WINNING]) expect(JSON.stringify(view)).toContain(word);
  });

  it('give_the_winner_its_own_price_and_the_contract_set_and_no_other_bid', () => {
    const view = viewOf(data, winner(), guarded);

    expect(view.access).toBe('awarded');
    expect(view.tender.award.price).toBe(84000000);
    expect(view.tender.evaluation).toBeNull();
    expect(view.contractSet).not.toEqual([]);
    expect(view.estimate).toBeNull();
    for (const word of OTHERS) expect(JSON.stringify(view)).not.toContain(word);
  });

  it.each(OTHER_PARTIES)('give_the_%s_no_price', (partyType) => {
    const viewer = viewerFor(partyType, undefined);
    if (!viewer) return;
    const view = viewOf(data, viewer, guarded);

    expect(view.access).toBe('outcome');
    expect(view.tender.award.price).toBeNull();
    const text = JSON.stringify(view);
    for (const word of [...OTHERS, WINNING]) expect(text).not.toContain(word);
  });

  it('give_every_consultant_the_contract_set_and_the_questions_it_reviews_against', () => {
    for (const partyType of OTHER_PARTIES.filter((one) => one.endsWith('consultant'))) {
      const view = viewOf(data, who(partyType), guarded);

      expect(view.contractSet, partyType).not.toEqual([]);
      expect(view.tender.clarifications, partyType).not.toEqual([]);
    }
  });

  it('give_another_contractor_neither_price_nor_contract_set', () => {
    const view = viewOf(data, who('main_contractor', 'Palmcool Building Services LLC'), guarded);

    expect(view.access).toBe('outcome');
    expect(view.contractSet).toEqual([]);
    const text = JSON.stringify(view);
    for (const word of [...OTHERS, WINNING]) expect(text).not.toContain(word);
  });
});

describe('the files a page may load', () => {
  const files = (viewer: Viewer) => filesFor(viewer, data.award);

  it('are_all_three_for_the_developer', () => {
    expect(files(who('developer'))).toEqual({ price: true, evaluation: true, estimate: true });
  });

  it('leave_the_estimate_out_of_a_consultants_page', () => {
    expect(files(who('lead_consultant', 'Alder and Finch Architects')).estimate).toBe(false);
  });

  it('are_the_price_alone_for_the_company_that_won', () => {
    expect(files(winner())).toEqual({ price: true, evaluation: false, estimate: false });
  });

  it('are_none_for_another_contractor', () => {
    expect(files(who('main_contractor', 'Palmcool Building Services LLC'))).toEqual({
      price: false,
      evaluation: false,
      estimate: false,
    });
  });
});

describe('the list of what was fixed', () => {
  const rows = (viewer: Viewer) =>
    decisionsOf(viewOf(data, viewer, guarded)).map((each) => each.id);

  it('has_the_estimate_and_the_recommendation_for_the_developer', () => {
    expect(rows(who('developer'))).toEqual(expect.arrayContaining(['estimate', 'recommendation']));
  });

  it('has_neither_for_the_contractor', () => {
    const shown = rows(winner());

    expect(shown).toContain('contractSet');
    expect(shown).not.toContain('estimate');
    expect(shown).not.toContain('recommendation');
  });

  it('dates_every_line_but_what_is_still_to_come', () => {
    const undated = decisionsOf(viewOf(data, who('developer'), guarded)).filter(
      (each) => !each.date,
    );

    expect(undated.map((each) => each.id)).toEqual(['completion']);
  });
});

describe('the figures of the comparison', () => {
  const tender = (
    seed as {
      provisional_tender: {
        tender: {
          bid_deadline_day: number;
          award_day: number;
          bidders: { id: string; price_aed: number; total_score: number | null }[];
        };
      };
    }
  ).provisional_tender.tender;
  const { evaluation } = guarded;

  it.each(evaluation.bidders)('add_up_for_$name', (bid) => {
    const price = evaluation.bill.reduce((sum, line) => sum + (line.prices[bid.id] ?? 0), 0);
    const score = evaluation.criteria.reduce((sum, each) => sum + (each.scores[bid.id] ?? 0), 0);
    const lowest = Math.min(...evaluation.bidders.map((each) => each.price_aed));

    expect(price).toBe(bid.price_aed);
    expect(score).toBe(bid.technical_score);
    expect(bid.commercial_score).toBeCloseTo((lowest / bid.price_aed) * 100, 1);
    expect(bid.total_score).toBeCloseTo(0.6 * bid.technical_score + 0.4 * bid.commercial_score, 1);
  });

  it('are_those_of_the_seed', () => {
    for (const bid of evaluation.bidders) {
      const same = tender.bidders.find((each) => each.id === bid.id);
      expect(bid.price_aed).toBe(same?.price_aed);
      expect(bid.total_score).toBe(same?.total_score);
    }
    expect(guarded.price).toBe(
      tender.bidders.find((each) => each.id === 'bid-ironbark')?.price_aed,
    );
  });

  it('price_no_company_that_failed_prequalification', () => {
    expect(JSON.stringify([evaluation.bidders, evaluation.bill, evaluation.criteria])).not.toMatch(
      /wrenmoor/i,
    );
    expect(evaluation.invited).toContainEqual({
      name: 'Wrenmoor Builders LLC',
      answer: 'not_qualified',
    });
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

  it('leaves_no_half_year_without_a_word_between_the_award_and_the_start', () => {
    const toStart = data.construction.slice(
      0,
      data.construction.findIndex((each) => each.id === 'works') + 1,
    );
    const at = toStart.map((each) => Date.parse(each.date));

    expect(at).toEqual([...at].sort((a, b) => a - b));
    for (const [index, day] of at.entries()) {
      expect((day - (at[index - 1] ?? day)) / 86_400_000).toBeLessThan(185);
    }
  });

  it('appoints_every_consultant_and_the_mep_contractor_with_a_date', () => {
    const named = JSON.stringify([data.design, data.construction]);

    for (const word of [
      'structural engineer',
      'cost consultant',
      'supervision',
      'MEP contractor',
    ]) {
      expect(named).toContain(word);
    }
  });

  // A demo is shown on any day: a week of todays, and the turn of the year.
  it.each(['2026-12-21', '2026-12-24', '2026-12-26', '2026-12-27', '2027-03-15', '2027-12-31'])(
    'has_nothing_on_a_day_off_when_today_is_%s',
    (today) => {
      const shown = stagesSchema.parse(read(raw, today));
      const sealed = evaluationSchema.parse(read(evaluationFile, today));
      const office = [
        // A stage's limit still to come is the contract's date, one on every page.
        ...shown.stages
          .flatMap((each) => [each.start_date, each.end_date])
          .filter((date) => date <= uaeToday()),
        ...shown.design.map((each) => each.date),
        ...shown.clarifications.map((each) => each.date),
        ...shown.award.addenda.map((each) => each.date),
        shown.award.issued_date,
        shown.award.deadline_date,
        shown.award.opened_date,
        shown.award.approved_date,
        shown.award.award_date,
        sealed.opening.date,
        sealed.recommendation.date,
        estimateSchema.parse(read(estimateFile, today)).date,
      ];
      const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

      for (const date of office) {
        expect([0, 6], date).not.toContain(weekday(date));
        expect(date.endsWith('01-01'), date).toBe(false);
      }
      // A letter, a permit and an appointment are office days, on whatever weekday it is shown.
      expect(shown.construction.filter((one) => one.office)).toHaveLength(8);
      for (const each of shown.construction.filter((one) => one.office)) {
        expect(weekday(each.date), each.id).not.toBe(6);
      }
      expect(shown.construction.find((each) => each.id === 'c-award')?.date).toBe(
        shown.award.award_date,
      );
      // The site works on Saturdays.
      for (const { date } of shown.construction) {
        expect(weekday(date), date).not.toBe(0);
        expect(date.endsWith('01-01'), date).toBe(false);
      }
      expect(shown.award.opened_date > shown.award.deadline_date).toBe(true);
      expect(sealed.opening.date).toBe(shown.award.opened_date);
    },
  );
});
