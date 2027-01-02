/**
 * The four tools over real records and real sessions: the assistant lists for each person what the
 * register's own screen lists for them, and nothing more (ledger L-078).
 */
import { ASSISTANT_STATEMENT_VERSION, type AssistantTurnResponse } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeModelAdapter } from '../../../src/modules/assistant/model/fake-model.adapter.js';
import { AssistantModelSource } from '../../../src/modules/assistant/model/model-source.js';
import { IDS } from '../../grants/grants-fixture.js';
import {
  BASE,
  call,
  decide,
  deliver,
  join,
  type Person,
  provided,
  run,
  sent,
  startWorldWith,
  stopWorld,
  userOf,
} from '../../support/submittal-world.js';

const REGISTERS = [
  { tool: 'list_rfis', asks: 'requests', type: 'rfi', path: '/rfis?limit=100' },
  { tool: 'list_submittals', asks: 'submittals', type: 'submittal', path: '/submittals?limit=100' },
  { tool: 'list_inspections', asks: 'inspections', type: 'wir', path: '/inspection-requests' },
  { tool: 'list_blockers', asks: 'blockers', type: 'blocker', path: '/blockers' },
] as const;
type Register = (typeof REGISTERS)[number]['type'];

/** `successor` is the consultant's engineer for one building, and no record here is in it. */
const ASKERS: readonly Person[] = [
  'engineer',
  'resident',
  'mechanical',
  'successor',
  'rival',
  'developer',
];

const made = {} as Record<Register, string>;

const node = async (table: 'wbs_nodes' | 'location_nodes', type: string, code: string) => {
  const { rows } = await run<{ id: string }>(
    `insert into ${table} (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, $3, $4, $4, '/' || $4, 0, $5, $5) returning id`,
    [IDS.tenantA, IDS.projectA1, type, code, userOf('engineer')],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error(`No ${table} row.`);
  return id;
};

async function created(path: string, body: object): Promise<{ id: string; rowVersion: number }> {
  const response = await call('engineer', 'POST', `${BASE}${path}`, { body });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string; rowVersion: number }>();
}

async function step(
  method: 'POST' | 'PUT',
  path: string,
  version: number,
  body?: object,
): Promise<number> {
  const response = await call('engineer', method, `${BASE}${path}`, {
    version,
    ...(body === undefined ? {} : { body }),
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ rowVersion: number }>().rowVersion;
}

beforeAll(async () => {
  await startWorldWith({ AI_CLIENT_SECTOR: 'commercial' });
  await join('successor');
  const building = await node('location_nodes', 'building', 'TA');
  const elsewhere = await node('location_nodes', 'building', 'TB');
  await run(
    `update project_member_roles set abac_conditions = $2
      where project_member_id in (select id from project_members where user_id = $1)`,
    [userOf('successor'), JSON.stringify({ disciplines: 'all', locations: [elsewhere] })],
  );
  await run(
    `insert into ai_feature_settings (tenant_id, feature, enabled, monthly_budget_micro_usd,
       accepted_by, accepted_at, statement_version)
     values ($1, 'assistant', true, 150000000, $2, now(), $3)`,
    [IDS.tenantA, userOf('engineer'), ASSISTANT_STATEMENT_VERSION],
  );
  provided(AssistantModelSource).use(
    new FakeModelAdapter(
      REGISTERS.map(({ asks, tool }) => ({ match: new RegExp(asks), calls: [{ name: tool }] })),
    ),
  );

  made.submittal = await sent();
  // Past the contractor's own check, so the consultant has it.
  await decide('checker', made.submittal, { outcome: 'approved' });
  await deliver();

  const rfi = await created('/rfis', {
    subject: 'Ceiling height clashes with the duct',
    question: 'Which one governs?',
    lang: 'en',
    disciplineCode: 'ARC',
    addressedOrganisationId: IDS.consultant,
    locationNodeId: building,
  });
  await step('POST', `/rfis/${rfi.id}/issue`, rfi.rowVersion);
  made.rfi = rfi.id;

  const wir = await created('/inspection-requests', {
    disciplineCode: 'CIVIL',
    wbsNodeId: await node('wbs_nodes', 'project', 'P'),
    locationNodeId: building,
    noItpReason: 'No plan point covers this pour.',
    lang: 'en',
  });
  const checked = await step('PUT', `/inspection-requests/${wir.id}/checklist`, wir.rowVersion, {
    items: ['approved_drawings', 'approved_materials', 'area_ready'].map((itemKey) => ({
      itemKey,
      answer: 'yes',
    })),
  });
  await step('POST', `/inspection-requests/${wir.id}/submit`, checked, {
    startsAt: '2099-01-05T06:00:00.000Z',
    endsAt: '2099-01-05T07:00:00.000Z',
  });
  made.wir = wir.id;

  const blocker = await created('/blockers', {
    clientId: randomUUID(),
    blockedOrgId: IDS.contractor,
    blockingOrgId: IDS.consultant,
    reasonCategory: 'preceding_work',
    titleEn: 'Ceiling not ready',
    locationId: building,
    neededBy: '2099-01-01',
    impactLevel: 'high',
    source: { kind: 'manual' },
  });
  made.blocker = (blocker as unknown as { blockerId: string }).blockerId;
});

afterAll(stopWorld);

async function onTheScreen(who: Person, path: string): Promise<string[]> {
  const response = await call(who, 'GET', `${BASE}${path}`);
  if (response.statusCode !== 200) return [];
  const body = response.json<{ data?: { id: string }[]; items?: { id: string }[] }>();
  return (body.data ?? body.items ?? []).map((row) => row.id);
}

async function fromTheAssistant(who: Person, asks: string): Promise<string[]> {
  const response = await call(who, 'POST', `${BASE}/assistant/turns`, {
    body: { question: `Which ${asks} are there?` },
  });
  expect(response.statusCode, response.body).toBe(201);
  const turn = response.json<AssistantTurnResponse>();
  expect(turn.status).toBe('done');
  return (turn.answer?.parts ?? []).flatMap((part) =>
    part.kind === 'records' ? part.records.map((record) => record.recordId) : [],
  );
}

describe.each(REGISTERS)('$tool', ({ asks, type, path }) => {
  it.each(ASKERS)('lists for the %s what their screen lists', async (who) => {
    expect(await fromTheAssistant(who, asks)).toEqual(await onTheScreen(who, path));
  });

  it('lists the record to the company that raised it', async () => {
    expect(await fromTheAssistant('engineer', asks)).toEqual([made[type]]);
  });

  it('lists nothing of it to another contractor', async () => {
    expect(await fromTheAssistant('rival', asks)).toEqual([]);
  });
});

describe('a consultant with limits', () => {
  it.each(['rfi', 'submittal', 'wir'] as const)(
    'for another trade is not told of the %s',
    async (type) => {
      const asks = REGISTERS.find((one) => one.type === type)?.asks ?? '';

      expect(await fromTheAssistant('mechanical', asks)).toEqual([]);
      expect(await fromTheAssistant('resident', asks)).toEqual([made[type]]);
    },
  );

  it.each(['rfi', 'wir'] as const)('for another building is not told of the %s', async (type) => {
    const asks = REGISTERS.find((one) => one.type === type)?.asks ?? '';

    expect(await fromTheAssistant('successor', asks)).toEqual([]);
  });
});
