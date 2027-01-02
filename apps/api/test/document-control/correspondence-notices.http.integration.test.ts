/**
 * Who is told about an instruction or a letter and in whose My Work it waits (M02-14), and what a
 * company that joins later is given, with the real application and the real consumers.
 */
import { randomUUID } from 'node:crypto';
import type { CorrespondenceDetail, WorkItemListResponse } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { instructionReadersOnActivationConsumer } from '../../src/modules/document-control/correspondence/readers-on-activation.consumer.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import { IDS } from '../grants/grants-fixture.js';
import { backdate } from '../support/backdate.js';
import {
  BASE,
  call,
  deliver,
  fixture,
  join,
  run,
  startWorld,
  stopWorld,
  userOf,
  users,
  type Person,
} from '../support/submittal-world.js';

beforeAll(async () => {
  await startWorld();
  await join('manager');
});
afterAll(stopWorld);

const INSTRUCTION = {
  kind: 'engineer_instruction',
  subject: 'Seal the floor sleeves',
  body: 'Seal every sleeve before the screed.',
  lang: 'en',
  toOrganisationId: IDS.contractor,
  disciplineCode: 'STR',
} as const;

const LETTER = {
  kind: 'letter',
  subject: 'Access to the north gate',
  body: 'We ask for the north gate from Monday.',
  lang: 'en',
  toOrganisationId: IDS.consultant,
} as const;

type Verb = 'send' | 'acknowledge' | 'state-effect' | 'close' | 'void';
const BODIES: Partial<Record<Verb, object>> = {
  'state-effect': { costEffect: false, timeEffect: true },
  void: { reason: 'Sent twice.' },
};

async function draft(who: Person, body: object): Promise<string> {
  const response = await call(who, 'POST', `${BASE}/correspondence`, { body });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<CorrespondenceDetail>().id;
}

async function move(who: Person, id: string, verb: Verb): Promise<void> {
  const { rows } = await run<{ row_version: number }>(
    'select row_version from correspondence where id = $1',
    [id],
  );
  const body = BODIES[verb];
  const response = await call(who, 'POST', `${BASE}/correspondence/${id}/${verb}`, {
    version: rows[0]?.row_version ?? 0,
    ...(body === undefined ? {} : { body }),
  });
  expect(response.statusCode, response.body).toBe(200);
  await deliver();
}

async function sent(who: Person = 'resident', body: object = INSTRUCTION): Promise<string> {
  const id = await draft(who, body);
  await move(who, id, 'send');
  return id;
}

/** Who has a row for this record, by type. */
async function told(id: string, typeKey: string): Promise<string[]> {
  const { rows } = await run<{ recipient_user_id: string }>(
    'select recipient_user_id from notification where record_id = $1 and type_key = $2',
    [id, typeKey],
  );
  const names = new Map([...users].map(([name, user]) => [user, name]));
  return rows.map((row) => names.get(row.recipient_user_id) ?? row.recipient_user_id).sort();
}

async function work(who: Person, id: string) {
  const response = await call(who, 'GET', '/api/v1/me/work-items?limit=100');
  expect(response.statusCode, response.body).toBe(200);
  return response
    .json<WorkItemListResponse>()
    .data.filter((item) => item.record.id === id)
    .map(({ kind, overdue }) => ({ kind, overdue }));
}

const EVERYBODY: readonly Person[] = ['engineer', 'checker', 'manager', 'resident', 'developer'];

async function waitsOnlyFor(id: string, expected: Partial<Record<Person, string>>): Promise<void> {
  for (const who of EVERYBODY) {
    const kinds = (await work(who, id)).map((item) => item.kind);
    expect(kinds, who).toEqual(expected[who] === undefined ? [] : [expected[who]]);
  }
}

const RECIPIENTS = ['checker', 'manager'] as const;
const toConfirm = { checker: 'correspondenceAcknowledge', manager: 'correspondenceAcknowledge' };

describe('a record of correspondence', () => {
  it('that is a draft tells nobody and waits for nobody', async () => {
    const id = await draft('resident', INSTRUCTION);
    await deliver();

    expect(await told(id, 'correspondence.sent')).toEqual([]);
    await waitsOnlyFor(id, {});
  });

  it('that is sent tells those who may confirm receipt, and waits for them', async () => {
    const id = await sent();

    expect(await told(id, 'correspondence.sent')).toEqual(RECIPIENTS);
    await waitsOnlyFor(id, toConfirm);

    await backdate(
      fixture.postgres.adminPool,
      `update correspondence set acknowledge_by = current_date - 2 where id = $1`,
      [id],
    );
    expect(await work('manager', id)).toEqual([
      { kind: 'correspondenceAcknowledge', overdue: true },
    ]);
  });

  const toState = { checker: 'correspondenceEffect', manager: 'correspondenceEffect' };

  it('that is confirmed tells the writer, and waits for nobody when no answer was asked', async () => {
    const id = await sent('resident', { ...LETTER, toOrganisationId: IDS.contractor });

    await move('manager', id, 'acknowledge');

    expect(await told(id, 'correspondence.acknowledged')).toEqual(['resident']);
    await waitsOnlyFor(id, {});
  });

  it('that is an instruction with no answer asked waits for its effect to be stated', async () => {
    const id = await sent();

    await move('manager', id, 'acknowledge');
    await waitsOnlyFor(id, toState);

    await move('manager', id, 'state-effect');
    await waitsOnlyFor(id, {});
  });

  it('that is an instruction answered without its effect waits for it, not for closing', async () => {
    const id = await sent();
    await move('manager', id, 'acknowledge');
    const answer = await draft('manager', { ...LETTER, repliesToId: id });
    await move('manager', answer, 'send');

    await waitsOnlyFor(id, toState);

    await move('manager', id, 'state-effect');
    await waitsOnlyFor(id, { resident: 'correspondenceClose' });
  });

  it('asking for an answer waits for who may give it, then for the writer to close', async () => {
    const replyBy = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    const id = await sent('resident', { ...INSTRUCTION, replyBy });
    await move('manager', id, 'acknowledge');

    await waitsOnlyFor(id, { checker: 'correspondenceReply', manager: 'correspondenceReply' });

    await move('manager', id, 'state-effect');
    expect(await told(id, 'correspondence.effect_stated')).toEqual(['resident']);

    const answer = await draft('manager', {
      ...LETTER,
      toOrganisationId: IDS.consultant,
      repliesToId: id,
    });
    await move('manager', answer, 'send');

    await waitsOnlyFor(id, { resident: 'correspondenceClose' });
    await move('resident', id, 'close');
    await waitsOnlyFor(id, {});
  });

  it('that is withdrawn tells the company it was sent to', async () => {
    const id = await sent();

    await move('resident', id, 'void');

    expect(await told(id, 'correspondence.voided')).toEqual(RECIPIENTS);
    await waitsOnlyFor(id, {});
  });
});

describe('news and work for the company written to', () => {
  it('shows no title in the bell once the reader’s trade limit hides the record', async () => {
    const id = await sent();
    const feed = async () =>
      (await call('checker', 'GET', '/api/v1/me/notifications?limit=50')).body;
    const limit = (disciplines: string) =>
      run(
        `update project_member_roles set abac_conditions = $1 where project_member_id in
           (select id from project_members where user_id = $2)`,
        [`{"disciplines": ${disciplines}, "locations": "all"}`, userOf('checker')],
      );
    expect(await feed()).toContain(id);

    await limit('["ARC"]');
    const limited = await feed().finally(() => limit('"all"'));

    expect(limited).not.toContain(INSTRUCTION.subject);
  });

  it('skips a person whose trade limit hides the record', async () => {
    // A letter has no trade, and this engineer reads MEP records only.
    const id = await sent('manager', LETTER);

    expect(await told(id, 'correspondence.sent')).toEqual(['resident']);
    expect(await work('mechanical', id)).toEqual([]);
    expect(await work('resident', id)).toHaveLength(1);
  });

  it('asks nothing of a company suspended before the news reached it', async () => {
    const id = await draft('resident', INSTRUCTION);
    const sending = await call('resident', 'POST', `${BASE}/correspondence/${id}/send`, {
      version: 1,
    });
    expect(sending.statusCode, sending.body).toBe(200);
    const contractorIs = (status: string) =>
      run(`update participants set status = $2 where organisation_id = $1`, [
        IDS.contractor,
        status,
      ]);

    await contractorIs('suspended');
    await deliver().finally(() => contractorIs('active'));

    expect(await told(id, 'correspondence.sent')).toEqual([]);
  });

  it('is not told once it is overtaken', async () => {
    const id = await draft('resident', INSTRUCTION);
    const act = (who: Person, verb: Verb, version: number) =>
      call(who, 'POST', `${BASE}/correspondence/${id}/${verb}`, { version });
    expect((await act('resident', 'send', 1)).statusCode).toBe(200);
    expect((await act('manager', 'acknowledge', 2)).statusCode).toBe(200);

    await deliver();

    expect(await told(id, 'correspondence.sent')).toEqual([]);
    expect(await told(id, 'correspondence.acknowledged')).toEqual(['resident']);
  });
});

const keys = new InMemoryEventKeys();
keys.rotateTo('k1');

/** Delivers "this company became active" to the consumer that shares the instructions. */
async function activated(organisationId: string, participantId: string): Promise<void> {
  const logger = recordingLogger();
  const consumer = instructionReadersOnActivationConsumer({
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

async function joins(partyType: string): Promise<{ orgId: string; participantId: string }> {
  const orgId = randomUUID();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, $3, $4::text[])`,
    [orgId, IDS.tenantA, `Company ${orgId}`, `{${partyType}}`],
  );
  const { rows } = await run<{ id: string }>(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, $4, 'active', 'user') returning id`,
    [IDS.tenantA, IDS.projectA1, orgId, partyType],
  );
  return { orgId, participantId: rows[0]?.id ?? '' };
}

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
    ['enabling_contractor', undefined],
  ])('%s gets the instructions that were sent, no letter and no draft', async (type, role) => {
    const instruction = await sent();
    const unsent = await draft('resident', INSTRUCTION);
    // From the same writer as the instruction, so that only its kind keeps it back.
    // It names a trade too: a letter without one would be kept back for that alone.
    const letter = await sent('resident', {
      ...LETTER,
      toOrganisationId: IDS.contractor,
      disciplineCode: 'STR',
    });
    const { orgId, participantId } = await joins(type);

    await activated(orgId, participantId);
    await activated(orgId, participantId);

    expect(await roleOf(instruction, orgId)).toBe(role);
    expect(await roleOf(unsent, orgId)).toBeUndefined();
    expect(await roleOf(letter, orgId)).toBeUndefined();
  });
});
