/**
 * Who sees a submittal without having a step of it (ledger L-083): the developer and every
 * consultant office of the project, from the moment it reaches the consultant's side. Real
 * sessions, the real application, real row security.
 */
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { SubmittalDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { submittalReadersOnActivationConsumer } from '../../src/modules/document-control/submittals/readers-on-activation.consumer.js';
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
  COMMENT,
  decide,
  deliver,
  fixture,
  join,
  read,
  run,
  SECOND_CONTRACTOR,
  sendNextRevision,
  sent,
  startWorld,
  stopWorld,
  SUPERVISOR,
  userOf,
  type Person,
} from '../support/submittal-world.js';

const OFFICES = ['developer', 'supervisor'] as const;
const INTERNAL_COMMENT = 'Our own check: the price sheet was taken out.';

async function addCompany(id: string, name: string, partyType: string, status = 'active') {
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, $3, $4::text[])`,
    [id, IDS.tenantA, name, `{${partyType}}`],
  );
  const { rows } = await run<{ id: string }>(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, $4, $5, 'user') returning id`,
    [IDS.tenantA, IDS.projectA1, id, partyType, status],
  );
  return rows[0]?.id ?? '';
}

beforeAll(async () => {
  await startWorld();
  await addCompany(SUPERVISOR, 'Site Supervisors', 'supervision_consultant');
  await join('supervisor');
});

afterAll(async () => {
  await stopWorld();
});

const get = (who: Person, path: string) => call(who, 'GET', `${BASE}${path}`);

async function register(who: Person): Promise<string[]> {
  const response = await get(who, '/submittals?limit=100');
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ data: { id: string }[] }>().data.map((row) => row.id);
}

const holders = async (recordId: string) =>
  (
    await run<{ org_id: string; grant_role: string }>(
      `select org_id, grant_role from record_party_grant where record_id = $1 order by org_id`,
      [recordId],
    )
  ).rows;

const holds = async (recordId: string, orgId: string) =>
  (await holders(recordId)).find((row) => row.org_id === orgId)?.grant_role;

/** The contractor's own check passes, so the consultant's review opens. */
const passCheck = (id: string) =>
  decide('checker', id, { outcome: 'approved', comment: INTERNAL_COMMENT });

async function reachedConsultant(): Promise<string> {
  const id = await sent();
  await passCheck(id);
  await deliver();
  return id;
}

async function expectHidden(who: Person, id: string): Promise<void> {
  expect((await get(who, `/submittals/${id}`)).statusCode).toBe(404);
  expect(await register(who)).not.toContain(id);
}

async function expectNothingWaits(who: Person, id: string): Promise<void> {
  for (const url of ['/api/v1/me/work-items', '/api/v1/me/notifications']) {
    const response = await call(who, 'GET', url);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.body).not.toContain(id);
  }
}

describe('before the consultant has it', () => {
  it('is hidden from the offices while the contractor checks its own work', async () => {
    const id = await sent();
    const { revisionId } = await read('engineer', id);

    for (const who of [...OFFICES, 'rival'] as const) await expectHidden(who, id);
    for (const orgId of [IDS.client, SUPERVISOR]) {
      expect(await holds(id, orgId)).toBeUndefined();
      expect(await holds(revisionId, orgId)).toBeUndefined();
    }
  });
});

describe('while the consultant reviews it', () => {
  it('is read by the developer and by every consultant office, and by no contractor', async () => {
    const id = await reachedConsultant();
    const own = await read('engineer', id);

    for (const who of OFFICES) {
      expect(await register(who)).toContain(id);
      const seen = await read(who, id);
      expect(seen).toMatchObject({
        ref: own.ref,
        titleEn: own.titleEn,
        state: own.state,
        files: own.files,
        actions: [],
      });
      expect(seen.reviewSteps.map((step) => step.status)).toEqual(
        own.reviewSteps.map((step) => step.status),
      );
      expect(seen.reviewSteps.flatMap((step) => step.choices)).toEqual([]);
      const file = seen.files[0]?.attachmentId ?? '';
      const opened = await get(who, `/attachments/${file}`);
      expect(opened.statusCode, `${who}: ${opened.body}`).toBe(200);
      expect((await get(who, `/submittals/${id}/revisions/${own.revisionId}`)).statusCode).toBe(
        200,
      );
      await expectNothingWaits(who, id);
    }
    await expectHidden('rival', id);
    expect(await holds(id, IDS.client)).toBe('copy');
    expect(await holds(id, SUPERVISOR)).toBe('copy');
    // The reviewing company keeps the grant of its step.
    expect(await holds(id, IDS.consultant)).toBe('reviewer');
  });

  it("never shows the offices the contractor's own check", async () => {
    const id = await reachedConsultant();
    const { revisionId } = await read('engineer', id);

    for (const who of OFFICES) {
      const detail = await get(who, `/submittals/${id}`);
      expect(detail.body).not.toContain(INTERNAL_COMMENT);
      const [check] = detail.json<SubmittalDetail>().reviewSteps;
      expect(check).toMatchObject({ outcome: null, outcomeCode: null });
      for (const path of [
        'signatures',
        `revisions/${revisionId}`,
        `revisions/${revisionId}/comments`,
      ]) {
        const response = await get(who, `/submittals/${id}/${path}`);
        expect(response.body).not.toContain(INTERNAL_COMMENT);
      }
    }
  });

  it('lets the offices read and nothing else', async () => {
    const id = await reachedConsultant();
    const before = await read('engineer', id);
    const file = before.files[0]?.attachmentId ?? '';

    for (const who of OFFICES) {
      const version = before.rowVersion;
      for (const [method, path, body] of [
        ['PUT', `files/${file}`, { role: 'datasheet' }],
        ['POST', 'submit', undefined],
        ['POST', 'recall', undefined],
        ['POST', 'withdraw', { reason: 'Not ours to withdraw.' }],
        ['POST', 'revisions', undefined],
      ] as const) {
        const response = await call(who, method, `${BASE}/submittals/${id}/${path}`, {
          version,
          ...(body === undefined ? {} : { body }),
        });
        expect([403, 404, 422], `${who} ${path}: ${response.body}`).toContain(response.statusCode);
      }
      const open = before.reviewSteps.find((step) => step.status === 'open');
      const decided = await call(who, 'POST', `${BASE}/workflow/steps/${open?.stepId}/decisions`, {
        body: { outcome: 'approved' },
        version: (await read('resident', id)).reviewSteps.at(-1)?.rowVersion ?? 0,
      });
      expect([403, 404, 409], `${who} decides: ${decided.body}`).toContain(decided.statusCode);
    }
    expect(await read('engineer', id)).toEqual(before);
  });
});

describe('after the answer', () => {
  it("shows the offices the consultant's answer, and still not the internal check", async () => {
    const id = await reachedConsultant();
    for (const who of OFFICES) {
      expect((await read(who, id)).reviewSteps.at(-1)).toMatchObject({ comment: null });
    }

    await decide('resident', id, { outcome: 'revise_and_resubmit', comment: COMMENT });
    await deliver();

    for (const who of OFFICES) {
      const [check, review] = (await read(who, id)).reviewSteps;
      expect(review).toMatchObject({ outcome: 'revise_and_resubmit', comment: COMMENT });
      expect(check).toMatchObject({ outcome: null, comment: null });
      await expectNothingWaits(who, id);
    }
    await expectHidden('rival', id);
  });

  it('gives a later revision at the same moment, not before', async () => {
    const id = await reachedConsultant();
    await decide('resident', id, { outcome: 'revise_and_resubmit', comment: COMMENT });
    await deliver();
    await sendNextRevision(id);
    const second = await read('engineer', id);

    for (const who of OFFICES) {
      expect(await read(who, id)).toMatchObject({ revisionNo: 1, state: 'returned' });
      expect((await get(who, `/submittals/${id}/revisions/${second.revisionId}`)).statusCode).toBe(
        404,
      );
    }
    await passCheck(id);

    for (const who of OFFICES) {
      expect(await read(who, id)).toMatchObject({ revisionNo: 2, revisionId: second.revisionId });
    }
    await expectHidden('rival', id);
  });
});

describe('a later change of who reviews', () => {
  it('passes nothing on in the name of the reviewing company, and is not refused for it', async () => {
    await join('controller');
    const id = await reachedConsultant();
    await join('successor');
    // Joined since, and the consumer has not run yet: a company that holds nothing.
    const orgId = randomUUID();
    await addCompany(orgId, 'Joined Meanwhile', 'mep_consultant');
    const open = (await read('resident', id)).reviewSteps.at(-1);

    const response = await call(
      'controller',
      'POST',
      `${BASE}/workflow/steps/${open?.stepId}/reassign`,
      {
        body: { reason: 'The reviewer is on leave.' },
        version: open?.rowVersion ?? 0,
      },
    );

    expect(response.statusCode, response.body).toBe(200);
    expect(await holds(id, orgId)).toBeUndefined();
  });
});

const keys = new InMemoryEventKeys();
keys.rotateTo('k1');

/** Delivers "this company became active" to the consumer that shares the submittals. */
async function activated(organisationId: string, participantId: string): Promise<void> {
  const logger = recordingLogger();
  const consumer = submittalReadersOnActivationConsumer({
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

describe('a company that joins later', () => {
  it.each([
    ['mep_consultant', 'copy'],
    ['pmc', 'copy'],
    ['enabling_contractor', undefined],
    ['testing_lab', undefined],
  ])('%s gets what has reached the consultant, and nothing else', async (partyType, role) => {
    const reached = await reachedConsultant();
    const checking = await sent();
    const orgId = randomUUID();
    const participantId = await addCompany(orgId, `Late ${partyType}`, partyType);

    await activated(orgId, participantId);

    expect(await holds(reached, orgId)).toBe(role);
    expect(await holds((await read('engineer', reached)).revisionId, orgId)).toBe(role);
    expect(await holds(checking, orgId)).toBeUndefined();
  });

  it('is given what was sent when the sending company becomes active again', async () => {
    const id = await reachedConsultant();
    const orgId = randomUUID();
    await addCompany(orgId, 'Missed', 'cost_consultant');

    await activated(IDS.contractor, randomUUID());

    expect(await holds(id, orgId)).toBe('copy');
  });

  it('is run twice without harm', async () => {
    const id = await reachedConsultant();
    const orgId = randomUUID();
    const participantId = await addCompany(orgId, 'Twice', 'design_subconsultant');

    await activated(orgId, participantId);
    const after = await holders(id);
    await activated(orgId, participantId);

    expect(await holders(id)).toEqual(after);
  });
});

describe('a removed company', () => {
  it('loses what it read, without any record to hand over', async () => {
    const orgId = randomUUID();
    await addCompany(orgId, 'Leaving Consultant', 'lead_consultant', 'invited');
    await run(`update participants set status = 'active' where organisation_id = $1`, [orgId]);
    const id = await reachedConsultant();
    expect(await holds(id, orgId)).toBe('copy');

    await run(`update participants set status = 'removed' where organisation_id = $1`, [orgId]);

    expect(await holds(id, orgId)).toBeUndefined();
  });
});

describe('the submittals that exist when this is installed', () => {
  const DRAFT = new URL('../../drizzle/drafts/P-READERS.sql', import.meta.url);

  async function migrate(): Promise<void> {
    const statements = readFileSync(DRAFT, 'utf8').split('--> statement-breakpoint');
    const client = await fixture.postgres.adminPool.connect();
    try {
      // As the migration runner does: the owner of the tables, not a superuser.
      await client.query('begin');
      await client.query('set local role pm_migrator');
      for (const statement of statements) await client.query(statement);
      await client.query('commit');
    } finally {
      await client.query('rollback');
      client.release();
    }
  }

  it('get their readers once, and only those that reached the consultant', async () => {
    const reached = await reachedConsultant();
    const checking = await sent();
    const { revisionId } = await read('engineer', reached);
    await run(
      `delete from record_party_grant where grant_role = 'copy' and record_id = any($1::uuid[])`,
      [[reached, revisionId]],
    );
    await expectHidden('developer', reached);

    await migrate();
    await migrate();

    for (const orgId of [IDS.client, SUPERVISOR]) {
      expect(await holds(reached, orgId)).toBe('copy');
      expect(await holds(revisionId, orgId)).toBe('copy');
      expect(await holds(checking, orgId)).toBeUndefined();
    }
    expect(await holds(reached, SECOND_CONTRACTOR)).toBeUndefined();
    expect((await read('developer', reached)).id).toBe(reached);
    const forced = await run<{ n: string }>(
      `select count(*) as n from pg_class where relrowsecurity and not relforcerowsecurity
        and relname in ('record_party_grant', 'participants', 'submittals',
          'submittal_revisions', 'submittal_review_steps')`,
    );
    expect(forced.rows[0]?.n).toBe('0');
  });
});
