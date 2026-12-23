import { describe, expect, it } from 'vitest';
import approvalsData from './data/approvals.yaml';
import inspectionsData from './data/inspections.yaml';
import { dayFrom, resolveSeed } from '../seed';
import { viewerFor } from '../viewer';
import { parseApprovals, parseInspections, STAGES } from './model';
import { authorityLinks } from './links';
import { COMPLETION } from './readiness-page';
import {
  actsNext,
  blockedBy,
  feeFor,
  needsAction,
  needsReinspection,
  requiredFor,
  stateOf,
  urgentFirst,
  waitingOn,
} from './rules';

const read = (data: unknown) => resolveSeed(data, '2026-12-24', (day) => day);
const { approvals, authorities } = parseApprovals(read(approvalsData));
const { inspections } = parseInspections(read(inspectionsData));
const byId = (id: string) => {
  const found = approvals.find((each) => each.id === id);
  if (!found) throw new Error(id);
  return found;
};
const who = (partyType: string) => {
  const viewer = viewerFor(partyType, undefined);
  if (!viewer) throw new Error(partyType);
  return viewer;
};

describe('the authority records', () => {
  it('tells_a_whole_story_of_a_tower', () => {
    expect(approvals).toHaveLength(45);
    expect(inspections).toHaveLength(26);
    expect(new Set(approvals.map((each) => each.stage))).toEqual(new Set(STAGES));
    expect(new Set(approvals.map(stateOf))).toEqual(
      new Set(['obtained', 'expiring', 'submitted', 'returned', 'not_started']),
    );
  });

  it('names_only_records_that_exist', () => {
    const ids = new Set(approvals.map((each) => each.id));
    const bodies = new Set(authorities.map((each) => each.id));
    for (const each of approvals) {
      expect(bodies).toContain(each.authority);
      for (const need of each.needs) expect(ids).toContain(need);
    }
    for (const each of inspections) {
      expect(bodies).toContain(each.authority);
      if (each.approval) expect(ids).toContain(each.approval);
      if (each.reinspection_of) {
        expect(inspections.map((one) => one.id)).toContain(each.reinspection_of);
      }
    }
  });

  it('never_holds_an_approval_before_what_it_needs', () => {
    for (const each of approvals.filter((one) => one.status === 'obtained')) {
      for (const need of each.needs) {
        const first = byId(need);
        expect(first.status, `${each.id} needs ${need}`).toBe('obtained');
        // A yearly registration was first had when it was needed; `decided` is its renewal.
        const had = first.renewal ? first.needed_day : (first.decided_day ?? 0);
        expect(had, `${each.id} needs ${need}`).toBeLessThanOrEqual(each.decided_day ?? 0);
      }
    }
  });

  it('numbers_every_record_999', () => {
    const numbers = [
      ...approvals.flatMap((each) => each.reference ?? []),
      ...inspections.flatMap((each) => each.certificate ?? []),
    ];
    for (const number of numbers) expect(number).toMatch(/^999-[A-Z]{3}-\d{4}$/);
  });

  it('links_each_inspection_to_its_approval', () => {
    expect(authorityLinks().length).toBe(inspections.filter((each) => each.approval).length);
  });
});

describe('the facts of the tower', () => {
  const visit = (id: string) => inspections.find((each) => each.id === id);

  it('pours_no_slab_of_the_frame_after_it_was_topped_out', () => {
    for (const each of inspections.filter((one) => /slab/i.test(one.title))) {
      expect(each.scheduled_day, each.title).toBeLessThanOrEqual(-36);
    }
    expect(visit('ins-009')?.title).toContain('Level 6');
    expect(visit('ins-009')?.scheduled_day).toBeLessThan(-80);
    expect(visit('ins-010')?.scheduled_day).toBeLessThan(-55);
  });

  it('names_no_law_before_it_was_in_force', () => {
    // In force, by the product's own reference (docs/product/source/regulations).
    const inForce: [RegExp, string][] = [
      [/Law 14 of 2025/, '2026-04-07'],
      [/Law 2 of 2026/, '2026-06-01'],
      [/Circular 9-1-3/, '2026-04-01'],
      [/Law 7 of 2025/, '2026-01-15'],
      [/July 2026/, '2026-07-01'],
      [/Cabinet Resolution 58 of 2026/, '2026-05-20'],
    ];
    for (const each of approvals) {
      for (const [instrument, from] of inForce) {
        if (!instrument.test(each.source?.instrument ?? '')) continue;
        expect((each.decided_date ?? '') >= from, `${each.id} ${String(instrument)}`).toBe(true);
      }
    }
  });

  it('gives_each_permit_the_life_it_has', () => {
    // An issue that would fall on a day off is shown on the working day before, hence the margin.
    const life = (id: string) => (byId(id).valid_until_day ?? 0) - (byId(id).decided_day ?? 0);
    for (const id of ['apv-003', 'apv-017']) {
      expect(life(id), id).toBeGreaterThanOrEqual(365);
      expect(life(id), id).toBeLessThanOrEqual(369);
    }
    // One year after the completion certificate.
    expect(byId('apv-019').valid_until_day).toBeGreaterThanOrEqual(
      byId(COMPLETION).needed_day + 365,
    );
    expect(life('apv-023')).toBeGreaterThanOrEqual(182);
    expect(life('apv-023')).toBeLessThanOrEqual(186);
  });

  it('keeps_the_order_of_the_works', () => {
    const day = (id: string) => byId(id).decided_day ?? 0;
    const piling = visit('ins-002')?.scheduled_day ?? 0;

    expect(byId('apv-022').needs).toContain('apv-029');
    expect(day('apv-029')).toBeLessThan(-380);
    expect(day('apv-034')).toBeLessThan(-370);
    for (const each of inspections.filter((one) => one.approval === 'apv-032')) {
      expect(each.scheduled_day).toBeLessThanOrEqual(day('apv-032'));
    }
    expect(day('apv-032')).toBeGreaterThanOrEqual(piling);
  });

  it('needs_the_first_fix_no_earlier_than_its_second_visit', () => {
    expect(byId('apv-035').needed_day).toBeGreaterThanOrEqual(
      (visit('ins-013')?.scheduled_day ?? 0) + 3,
    );
  });

  it('asks_for_everything_before_completion', () => {
    expect(byId(COMPLETION).needs).toEqual(expect.arrayContaining(['apv-020', 'apv-039']));
    expect(byId('apv-041').needs).toContain('apv-042');
  });

  it('numbers_each_series_by_date', () => {
    const rising = (rows: { number: string; day: number }[]) => {
      const ordered = [...rows].sort((a, b) => a.number.localeCompare(b.number));
      for (const [index, row] of ordered.entries()) {
        expect(row.day, row.number).toBeGreaterThanOrEqual(ordered[index - 1]?.day ?? row.day);
      }
    };
    for (const series of ['PLN', 'DES', 'PRM', 'CON']) {
      rising(
        approvals
          .filter((each) => each.reference?.includes(series))
          .map((each) => ({
            number: each.reference ?? '',
            // The date a reader sees beside the number: when it was given, else when it was sent.
            day: (each.status === 'obtained' ? each.decided_day : each.submitted_day) ?? 0,
          })),
      );
    }
    rising(
      inspections
        .filter((each) => each.certificate)
        .map((each) => ({ number: each.certificate ?? '', day: each.scheduled_day })),
    );
  });

  it('shows_more_than_one_failed_visit_of_the_last_weeks', () => {
    const recent = inspections.filter(
      (each) => each.result === 'failed' && each.scheduled_day > -30,
    );

    expect(recent.length).toBeGreaterThan(1);
  });
});

describe('what follows from them', () => {
  it('says_what_waits_and_who_acts', () => {
    const completion = byId(COMPLETION);
    expect(waitingOn(completion, approvals).map((each) => each.id)).toContain('apv-041');
    expect(blockedBy(byId('apv-035'), approvals).map((each) => each.id)).toEqual(['apv-041']);
    expect(requiredFor(COMPLETION, approvals).map((each) => each.id)).toContain('apv-006');
    expect(actsNext(byId('apv-031'))).toBe('mep-palmcool');
    expect(actsNext(byId('apv-036'))).toBe('authority');
    expect(actsNext(byId('apv-020'))).toBeNull();
  });

  it('puts_before_the_reader_what_needs_somebody_now', () => {
    const urgent = urgentFirst(approvals.filter(needsAction));

    expect(urgent.map((each) => each.id)).toEqual([
      'apv-026',
      'apv-023',
      'apv-031',
      'apv-025',
      'apv-035',
      'apv-024',
    ]);
    // The head of the list is a permit that truly runs out.
    expect(urgent[0] && stateOf(urgent[0])).toBe('expiring');
  });

  it('asks_for_a_second_visit_until_one_passes', () => {
    const failed = inspections.filter((each) => needsReinspection(each, inspections));
    expect(failed.map((each) => each.id)).toEqual(['ins-012', 'ins-025']);
  });
});

describe('the days of the visits', () => {
  // A demo is shown on any day: a week of todays, and the turn of the year.
  it.each([
    '2026-12-21',
    '2026-12-22',
    '2026-12-23',
    '2026-12-24',
    '2026-12-25',
    '2026-12-26',
    '2026-12-27',
    '2027-03-15',
    '2027-12-31',
  ])('are_working_days_when_today_is_%s', (today) => {
    const shown = parseInspections(resolveSeed(inspectionsData, today, (day) => day)).inspections;

    for (const each of shown) {
      const weekday = new Date(`${each.scheduled_date}T00:00:00Z`).getUTCDay();
      expect([0, 6], `${each.id} ${each.scheduled_date}`).not.toContain(weekday);
      expect(each.scheduled_date.endsWith('01-01'), each.id).toBe(false);
      expect(each.scheduled_date).toBe(dayFrom(today, each.scheduled_day));
      // What has happened stays in the past, and what is planned stays ahead.
      expect(each.scheduled_day < 0, each.id).toBe(each.result !== 'planned');
    }
    // A second visit stays after the first.
    for (const second of shown.filter((each) => each.reinspection_of)) {
      const first = shown.find((each) => each.id === second.reinspection_of);
      expect(second.scheduled_day).toBeGreaterThan(first?.scheduled_day ?? 0);
    }
  });
});

describe('the days of the applications', () => {
  it.each(['2026-12-24', '2026-12-26', '2026-12-27', '2027-03-15'])(
    'are_working_days_when_today_is_%s',
    (today) => {
      const shown = parseApprovals(resolveSeed(approvalsData, today, (day) => day)).approvals;

      for (const each of shown) {
        for (const date of [each.submitted_date, each.decided_date]) {
          if (!date) continue;
          expect([0, 6], `${each.id} ${date}`).not.toContain(
            new Date(`${date}T00:00:00Z`).getUTCDay(),
          );
          expect(date.endsWith('01-01'), each.id).toBe(false);
        }
      }
    },
  );
});

describe('who reads a fee', () => {
  const developers = byId('apv-020');
  const contractors = byId('apv-022');

  it('shows_the_client_side_what_the_developer_pays_and_no_more', () => {
    expect(feeFor(developers, who('developer'))).toBe(186000);
    expect(feeFor(developers, who('pmc'))).toBe(186000);
    expect(feeFor(contractors, who('developer'))).toBeUndefined();
  });

  it('shows_a_company_its_own_fee', () => {
    expect(feeFor(contractors, who('main_contractor'))).toBe(9000);
  });

  it('shows_a_consultant_and_another_company_no_amount', () => {
    for (const each of [developers, contractors]) {
      expect(feeFor(each, who('lead_consultant'))).toBeUndefined();
    }
    expect(feeFor(developers, who('main_contractor'))).toBeUndefined();
  });
});
