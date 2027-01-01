/**
 * Who reads a request for information that two other companies exchange (RULINGS §32, ledger
 * L-083): the client's side, every main consultant and the design office of its trade. They read and
 * write nothing. Real sessions, the real application, real row security.
 */
import { randomUUID } from 'node:crypto';
import type { RfiDetail, RfiListResponse } from '@pm/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { rfiReadersOnActivationConsumer } from '../../src/modules/document-control/rfis/readers-on-activation.consumer.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  BASE,
  call,
  DESIGNER,
  fixture,
  join,
  OTHER_DESIGNER,
  run,
  startWorld,
  stopWorld,
  SUPERVISOR,
  userOf,
  type Person,
} from '../support/submittal-world.js';

async function addCompany(id: string, partyType: string): Promise<string> {
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, $3, $4::text[])`,
    [id, IDS.tenantA, `Company ${id}`, `{${partyType}}`],
  );
  const { rows } = await run<{ id: string }>(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, $4, 'active', 'user') returning id`,
    [IDS.tenantA, IDS.projectA1, id, partyType],
  );
  return rows[0]?.id ?? '';
}

/** Makes the office answer for a trade in the responsibility matrix. */
async function answersFor(tradeCode: string, participantId: string): Promise<void> {
  const { rows } = await run<{ id: string }>(
    `insert into trade (tenant_id, code, name_en, name_ar, status)
     values ($1, $2, $2, $2, 'active')
     on conflict (tenant_id, code) do update set code = excluded.code returning id`,
    [IDS.tenantA, tradeCode],
  );
  await run(
    `insert into responsibility_rows (tenant_id, project_id, owner_org_id, kind, trade_id,
       responsible_participant_id)
     values ($1, $2, $3, 'default_reviewer', $4, $5)`,
    [IDS.tenantA, IDS.projectA1, IDS.client, rows[0]?.id, participantId],
  );
}

beforeAll(async () => {
  await startWorld();
  await addCompany(SUPERVISOR, 'supervision_consultant');
  await answersFor('arc', await addCompany(DESIGNER, 'design_subconsultant'));
  await answersFor('str', await addCompany(OTHER_DESIGNER, 'design_subconsultant'));
  for (const who of ['supervisor', 'designer', 'otherDesigner'] as const) await join(who);
});

afterAll(stopWorld);

const get = (who: Person, path: string) => call(who, 'GET', `${BASE}${path}`);

async function read(who: Person, id: string): Promise<RfiDetail> {
  const response = await get(who, `/rfis/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RfiDetail>();
}

async function command(who: Person, id: string, verb: string, body?: object) {
  const { rowVersion } = await read('engineer', id);
  return call(who, 'POST', `${BASE}/rfis/${id}/${verb}`, {
    version: rowVersion,
    ...(body === undefined ? {} : { body }),
  });
}

async function draft(): Promise<string> {
  const response = await call('engineer', 'POST', `${BASE}/rfis`, {
    body: {
      subject: 'Ceiling height clashes with the duct',
      question: 'Which one governs?',
      lang: 'en',
      disciplineCode: 'ARC',
      addressedOrganisationId: IDS.consultant,
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<RfiDetail>().id;
}

async function sent(): Promise<string> {
  const id = await draft();
  expect((await command('engineer', id, 'issue')).statusCode).toBe(200);
  return id;
}

async function answered(): Promise<string> {
  const id = await sent();
  const body = { body: 'Keep 2700.', lang: 'en', costImpact: true, timeImpact: true };
  expect((await command('resident', id, 'answer', body)).statusCode).toBe(200);
  return id;
}

const listed = async (who: Person): Promise<string[]> => {
  const response = await get(who, '/rfis?limit=100');
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RfiListResponse>().data.map((rfi) => rfi.id);
};

describe.each([
  { who: 'developer', as: 'the client' },
  { who: 'supervisor', as: 'a main consultant that is not asked' },
  { who: 'designer', as: 'the design office of the trade' },
] as const)('$who, $as', ({ who }) => {
  it('does not see a draft', async () => {
    const id = await draft();

    expect((await get(who, `/rfis/${id}`)).statusCode).toBe(404);
    expect(await listed(who)).not.toContain(id);
  });

  it('reads the request and its answer, the time effect and that there is a cost', async () => {
    const id = await answered();

    const seen = await read(who, id);

    expect(seen).toMatchObject({ actions: [], costImpact: true, timeImpact: true });
    expect(seen.entries.map((entry) => entry.body)).toEqual(['Keep 2700.']);
    expect(await listed(who)).toContain(id);
  });

  it.each(['reply', 'request-clarification', 'answer', 'close', 'void'])(
    'cannot %s it',
    async (verb) => {
      const id = await sent();
      const before = await read('engineer', id);

      const response = await command(who, id, verb, {
        body: 'Words.',
        lang: 'en',
        timeImpact: false,
        reason: 'Words.',
      });

      expect(response.statusCode, response.body).toBeGreaterThanOrEqual(400);
      expect(response.statusCode).toBeLessThan(500);
      expect(await read('engineer', id)).toEqual(before);
    },
  );
});

describe.each([
  { who: 'rival', as: 'another contractor' },
  { who: 'otherDesigner', as: 'a design office of another trade' },
] as const)('$who, $as', ({ who }) => {
  it('sees nothing of it', async () => {
    const id = await answered();

    expect((await get(who, `/rfis/${id}`)).statusCode).toBe(404);
    expect(await listed(who)).not.toContain(id);
  });
});

const keys = new InMemoryEventKeys();
keys.rotateTo('k1');

/** Delivers "this company became active" to the consumer that shares the requests. */
async function activated(organisationId: string, participantId: string): Promise<void> {
  const logger = recordingLogger();
  const consumer = rfiReadersOnActivationConsumer({
    database: fixture.database,
    grants: new RecordGrantService(new AuditWriter()),
    logger,
  });
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventType: 'participant.activated.v1',
    aggregateType: 'participant',
    aggregateId: participantId,
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    actor: { type: 'user', id: userOf('engineer') },
    payload: { participant_id: participantId, organisation_id: organisationId },
  });
  await runConsumerDelivery(
    { database: fixture.database, keys: keys.verifyOnly(), clock: systemClock, logger },
    consumer,
    envelope,
  );
}

const setStatus = (orgId: string, status: string) =>
  run(`update participants set status = $2 where organisation_id = $1`, [orgId, status]);

const roleOf = async (id: string, orgId: string) =>
  (
    await run<{ grant_role: string }>(
      `select grant_role from record_party_grant where record_id = $1 and org_id = $2`,
      [id, orgId],
    )
  ).rows[0]?.grant_role;

describe('a company that joins later', () => {
  it.each([
    ['pmc', 'copy'],
    ['cost_consultant', 'copy'],
    ['design_subconsultant', undefined],
    ['enabling_contractor', undefined],
  ])('%s gets what was sent, and no draft', async (partyType, role) => {
    const open = await sent();
    const unsent = await draft();
    const orgId = randomUUID();
    const participantId = await addCompany(orgId, partyType);

    await activated(orgId, participantId);
    await activated(orgId, participantId);

    expect(await roleOf(open, orgId)).toBe(role);
    expect(await roleOf(unsent, orgId)).toBeUndefined();
  });

  it('is not given what another company that joined is missing', async () => {
    const id = await sent();
    const missing = randomUUID();
    await addCompany(missing, 'pmc');
    const joined = randomUUID();
    const participantId = await addCompany(joined, 'cost_consultant');

    await activated(joined, participantId);

    expect(await roleOf(id, joined)).toBe('copy');
    expect(await roleOf(id, missing)).toBeUndefined();
  });

  it('is given nothing of a company that is not active any more', async () => {
    const id = await sent();
    const orgId = randomUUID();
    const participantId = await addCompany(orgId, 'pmc');
    await setStatus(IDS.contractor, 'suspended');

    await activated(orgId, participantId).finally(() => setStatus(IDS.contractor, 'active'));

    expect(await roleOf(id, orgId)).toBeUndefined();
  });

  it('gets the files of an answer with it', async () => {
    const id = await sent();
    const put = await call('resident', 'PUT', `${BASE}/rfis/${id}/answer-files`);
    expect(put.statusCode, put.body).toBe(200);
    const holder = put.json<{ id: string }>().id;
    await command('resident', id, 'answer', { body: 'As marked.', lang: 'en' });
    const orgId = randomUUID();
    const participantId = await addCompany(orgId, 'pmc');

    await activated(orgId, participantId);

    expect(await roleOf(holder, orgId)).toBe('copy');
  });

  it('is given what was sent when the company that asked becomes active again', async () => {
    const id = await sent();
    const orgId = randomUUID();
    await addCompany(orgId, 'cost_consultant');

    await activated(IDS.contractor, randomUUID());

    expect(await roleOf(id, orgId)).toBe('copy');
  });

  /**
   * A request of the contractor, answered with a place for files while the contractor is suspended.
   * The contractor is left suspended.
   */
  async function answeredWhileSuspended(): Promise<{ id: string; holder: string }> {
    const id = await sent();
    const put = await call('resident', 'PUT', `${BASE}/rfis/${id}/answer-files`);
    expect(put.statusCode, put.body).toBe(200);
    const holder = put.json<{ id: string }>().id;
    await setStatus(IDS.contractor, 'suspended');
    const sentBack = await command('resident', id, 'answer', { body: 'As marked.', lang: 'en' });
    expect(sentBack.statusCode, sentBack.body).toBe(200);
    return { id, holder };
  }

  afterEach(() => setStatus(IDS.contractor, 'active'));

  it('takes an answer with files while the company that asked is suspended', async () => {
    const { id, holder } = await answeredWhileSuspended();

    expect((await read('engineer', id)).state).toBe('answered');
    // A suspended company is given nothing new.
    expect(await roleOf(holder, IDS.contractor)).toBeUndefined();
    expect(await roleOf(holder, IDS.client)).toBe('copy');
  });

  it('gives the company that asked those files when it becomes active again', async () => {
    const { holder } = await answeredWhileSuspended();
    await setStatus(IDS.contractor, 'active');

    await activated(IDS.contractor, randomUUID());
    await activated(IDS.contractor, randomUUID());

    expect(await roleOf(holder, IDS.contractor)).toBe('addressee');
  });

  it('passes nothing to a still suspended asker when the answering company is activated', async () => {
    const { holder } = await answeredWhileSuspended();

    await activated(IDS.consultant, randomUUID());

    expect(await roleOf(holder, IDS.contractor)).toBeUndefined();
  });
});
