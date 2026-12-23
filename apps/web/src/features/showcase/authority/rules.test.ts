import { describe, expect, it } from 'vitest';
import approvalsData from './data/approvals.yaml';
import inspectionsData from './data/inspections.yaml';
import { resolveSeed } from '../seed';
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
    expect(inspections).toHaveLength(22);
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
        expect(byId(need).status, `${each.id} needs ${need}`).toBe('obtained');
        expect(byId(need).decided_day).toBeLessThanOrEqual(each.decided_day ?? 0);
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
    expect(approvals.filter(needsAction).map((each) => each.id)).toEqual([
      'apv-019',
      'apv-023',
      'apv-024',
      'apv-025',
      'apv-026',
      'apv-031',
      'apv-035',
    ]);
  });

  it('books_no_visit_on_a_weekend_or_new_year_of_the_showing', () => {
    const off = inspections.filter((each) => {
      const date = new Date(`${each.scheduled_date}T00:00:00Z`);
      return [0, 6].includes(date.getUTCDay()) || each.scheduled_date.endsWith('01-01');
    });
    expect(off).toEqual([]);
  });

  it('asks_for_a_second_visit_until_one_passes', () => {
    const failed = inspections.filter((each) => needsReinspection(each, inspections));
    expect(failed.map((each) => each.id)).toEqual(['ins-012']);
  });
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
