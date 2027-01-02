/**
 * The figures and the reads other screens are given: each company counts only what it may see
 * (design `client-decisions-and-owner-brief.md` §5.1, AC-CD-1).
 */
import { randomUUID } from 'node:crypto';
import type { DecisionDetail, DecisionSummary, RfiDetail } from '@pm/contracts';
import type { Principal, RoleId } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClientDecisions } from '../../src/modules/client-decisions/decision.reads.js';
import { addDays, dubaiDateOf } from '../../src/platform/calendar/civil-date.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  call,
  type Person,
  provided,
  run,
  startStoryWith,
  stopStory,
  userOf,
} from '../document-control/submittal-story.fixture.js';
import { withSignedApprovals } from './decision-story.fixture.js';

const BASE = '/client-decisions';
const SOON = addDays(dubaiDateOf(new Date()), 3);
const NOTHING: DecisionSummary = {
  open: 0,
  overdue: 0,
  dueNext7Days: 0,
  byCategory: [],
  maxDeclaredSlipDays: 0,
  oldestOverdueDays: 0,
  decidedLateLast30Days: 0,
};

const ids = { late: '', soon: '', far: '', rfi: '' };

async function ready(overrides: Record<string, unknown>) {
  const made = await call('manager', 'POST', BASE, {
    body: {
      titleEn: 'Stone or tile',
      category: 'finish_selection',
      responseKind: 'answer',
      lang: 'en',
      addressedOrganisationId: IDS.client,
      dueDate: '2099-03-01',
      dueReasonCode: 'no_programme_link',
      description: 'Which one?',
      effectAreas: ['programme'],
      lateEffectText: 'The floor waits.',
      lateEffectLang: 'en',
      ...overrides,
    },
  });
  expect(made.statusCode, made.body).toBe(201);
  return made.json<DecisionDetail>();
}

async function sent(overrides: Record<string, unknown>) {
  const draft = await ready(overrides);
  const response = await call('manager', 'POST', `${BASE}/${draft.id}/submit`, {
    body: {},
    version: draft.rowVersion,
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<DecisionDetail>();
}

async function answered(decision: DecisionDetail) {
  const response = await call('developer', 'POST', `${BASE}/${decision.id}/answer`, {
    body: { note: 'Stone.', noteLang: 'en' },
    version: decision.rowVersion,
  });
  expect(response.statusCode, response.body).toBe(200);
}

const summaryOf = async (who: Person) => {
  const response = await call(who, 'GET', `${BASE}/summary`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<DecisionSummary>();
};

beforeAll(async () => {
  await startStoryWith(withSignedApprovals);
  const asked = await call('engineer', 'POST', '/rfis', {
    body: {
      subject: 'Floor finish',
      question: 'Which stone?',
      lang: 'en',
      disciplineCode: 'ARC',
      addressedOrganisationId: IDS.consultant,
    },
  });
  expect(asked.statusCode, asked.body).toBe(201);
  ids.rfi = asked.json<RfiDetail>().id;
  ids.late = (
    await sent({
      dueDate: '2020-01-06',
      criticalToHandover: true,
      slipDaysPerDayLate: 1,
      disciplineCode: 'MEP',
      sourceKind: 'rfi',
      sourceRefId: ids.rfi,
    })
  ).id;
  ids.soon = (await sent({ dueDate: SOON, category: 'scope_choice' })).id;
  ids.far = (await sent({})).id;
  const old = await sent({ dueDate: '2020-01-06' });
  await answered(old);
  // Answered in time, and answered late but long ago: neither is a late answer of this month.
  await answered(await sent({}));
  const longAgo = await sent({ dueDate: '2020-01-06' });
  await answered(longAgo);
  await run(`update client_decisions set decided_at = now() - interval '40 days' where id = $1`, [
    longAgo.id,
  ]);
  await ready({ dueDate: '2020-01-06' });
});
afterAll(stopStory);

describe('the summary of the log', () => {
  it('counts what waits, what is late and what is due this week, for all who hold a copy', async () => {
    for (const who of ['manager', 'developer', 'resident'] as const) {
      const summary = await summaryOf(who);
      expect(summary, who).toMatchObject({
        open: 3,
        overdue: 1,
        dueNext7Days: 1,
        decidedLateLast30Days: 1,
        byCategory: [
          { category: 'finish_selection', open: 2, overdue: 1 },
          { category: 'scope_choice', open: 1, overdue: 0 },
        ],
      });
      expect(summary.oldestOverdueDays, who).toBeGreaterThan(1000);
      expect(summary.maxDeclaredSlipDays, who).toBe(summary.oldestOverdueDays);
    }
  });

  it('is empty for a company that holds none of them', async () => {
    expect(await summaryOf('stranger')).toEqual(NOTHING);
  });

  it('leaves out another trade for a person limited to one', async () => {
    const limit = (disciplines: string) =>
      run(
        `update project_member_roles set abac_conditions = jsonb_build_object(
           'disciplines', $2::jsonb, 'locations', 'all')
         where role_key = 'project_manager'
           and project_member_id in (select id from project_members where user_id = $1)`,
        [userOf('manager'), disciplines],
      );
    await limit('["ARC"]');
    try {
      expect(await summaryOf('manager')).toMatchObject({ overdue: 0, maxDeclaredSlipDays: 0 });
    } finally {
      await limit('"all"');
    }
  });
});

describe('the reads given to other screens', () => {
  const principal = (who: Person, orgId: string, roleId: RoleId): Principal => ({
    tenantId: IDS.tenantA,
    userId: userOf(who),
    orgId,
    partyType: 'developer',
    partyTypeId: 'developer',
    assignments: [
      {
        roleId,
        scope: { level: 'project', projectId: IDS.projectA1 },
        disciplines: 'all',
        locationPrefixes: 'all',
      },
    ],
  });
  const client = () => principal('developer', IDS.client, 'developer_representative');
  const other = () => principal('stranger', randomUUID(), 'developer_representative');

  it('lists what the asked company has to decide, by date, and nothing for another', async () => {
    const reads = provided(ClientDecisions);
    const waiting = await reads.waiting(client(), {
      projectId: IDS.projectA1,
      scope: 'organisation',
      limit: 10,
    });
    expect(waiting.map((row) => row.decisionId)).toEqual([ids.late, ids.soon, ids.far]);
    expect(waiting[0]).toMatchObject({ overdue: true, effectBasis: 'declared' });
    expect(
      await reads.waiting(client(), { projectId: IDS.projectA1, scope: 'mine', limit: 1 }),
    ).toHaveLength(1);
    expect(
      await reads.waiting(other(), {
        projectId: IDS.projectA1,
        scope: 'organisation',
        limit: 10,
      }),
    ).toEqual([]);
  });

  it('leaves out another trade, and what the person may not answer', async () => {
    const reads = provided(ClientDecisions);
    const [assignment] = client().assignments;
    if (assignment === undefined) throw new Error('the client has no role');
    const architect = { ...client(), assignments: [{ ...assignment, disciplines: ['ARC'] }] };
    const viewOnly = principal('developer', IDS.client, 'development_manager');
    const query = { projectId: IDS.projectA1, scope: 'organisation', limit: 10 } as const;

    const seen = await reads.waiting(architect, query);
    expect(seen.map((row) => row.decisionId)).not.toContain(ids.late);
    const record = { projectId: IDS.projectA1, kind: 'rfi', id: ids.rfi } as const;
    expect(await reads.forRecord(architect, record)).toEqual([]);

    expect(await reads.waiting(viewOnly, query)).toHaveLength(3);
    expect(await reads.waiting(viewOnly, { ...query, scope: 'mine' })).toEqual([]);
  });

  it('names the decisions about a record, only to who may see them', async () => {
    const reads = provided(ClientDecisions);
    const record = { projectId: IDS.projectA1, kind: 'rfi', id: ids.rfi } as const;
    expect(await reads.forRecord(client(), record)).toEqual([
      expect.objectContaining({ decisionId: ids.late, status: 'open', overdue: true }),
    ]);
    expect(await reads.forRecord(other(), record)).toEqual([]);
  });

  it('goes on telling the others the version last sent while a decision is returned', async () => {
    const call_ = (
      who: Person,
      verb: 'POST' | 'PATCH',
      path: string,
      body: object,
      version: number,
    ) => call(who, verb, path, { body, version });
    const read = async (who: Person) =>
      (await call(who, 'GET', `${BASE}/${ids.late}`)).json<DecisionDetail>();
    const returned = await call_(
      'developer',
      'POST',
      `${BASE}/${ids.late}/return`,
      { comment: 'Show a darker stone.' },
      (await read('developer')).rowVersion,
    );
    expect(returned.statusCode, returned.body).toBe(200);
    const edited = await call_(
      'manager',
      'PATCH',
      `${BASE}/${ids.late}`,
      {
        titleEn: 'Not sent yet',
        dueDate: '2099-05-05',
        dueReasonCode: 'no_programme_link',
        disciplineCode: 'ARC',
        sourceKind: 'manual',
        sourceRefId: null,
      },
      (await read('manager')).rowVersion,
    );
    expect(edited.statusCode, edited.body).toBe(200);

    const reads = provided(ClientDecisions);
    // The client reads the due date and the trade last sent; the raiser reads its own change.
    expect(await summaryOf('developer')).toMatchObject({ open: 3, overdue: 1 });
    expect(await summaryOf('manager')).toMatchObject({ open: 3, overdue: 0 });
    const [assignment] = client().assignments;
    if (assignment === undefined) throw new Error('the client has no role');
    const architect = { ...client(), assignments: [{ ...assignment, disciplines: ['ARC'] }] };
    expect(await reads.summary(architect, IDS.projectA1)).toMatchObject({ overdue: 0 });
    // So is the record it was raised from: the removal has not gone out.
    const record = { projectId: IDS.projectA1, kind: 'rfi', id: ids.rfi } as const;
    expect(await reads.forRecord(client(), record)).toEqual([
      expect.objectContaining({ decisionId: ids.late, dueOn: '2020-01-06', overdue: true }),
    ]);
    const raiser = principal('manager', IDS.contractor, 'project_manager');
    expect(await reads.forRecord(raiser, record)).toEqual([]);
  });
});
