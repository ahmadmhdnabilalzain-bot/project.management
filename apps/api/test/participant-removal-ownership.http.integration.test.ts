/**
 * After a hand-over the receiver is the company of the records, not only a reader of them: it
 * revises and publishes the drawings, sends a returned submittal again, closes and issues the
 * requests for information, and a company that joins later is given them. Real sessions and rows.
 */
import { randomUUID } from 'node:crypto';
import type { DrawingDetail, RfiDetail, SubmittalDetail } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { submittalReadersOnActivationConsumer } from '../src/modules/document-control/submittals/readers-on-activation.consumer.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { systemClock } from '../src/platform/events/clock.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { RecordGrantService } from '../src/platform/grants/record-grant.service.js';
import { recordingLogger, signedEnvelopeFor } from './events/support.js';
import { IDS } from './grants/grants-fixture.js';
import { seedWorkPackage } from './support/work-package.js';
import {
  asCompany,
  BASE,
  call,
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
  uploaded,
  userOf,
} from './support/submittal-world.js';

interface Records {
  returned: string;
  approved: string;
  drawing: string;
  revision: string;
  answered: string;
  draft: string;
}
let held: Records;

async function stored(revisionId: string): Promise<void> {
  const id = randomUUID();
  await run(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
       uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
       storage_key)
     values ($1, $2, $3, 'drawing_revision', $4, $5, $6, 'a.pdf', 'application/pdf', 2048, $7)`,
    [
      id,
      IDS.tenantA,
      IDS.projectA1,
      revisionId,
      IDS.contractor,
      userOf('checker'),
      `t/${IDS.tenantA}/${IDS.projectA1}/stored/protected-${id}`,
    ],
  );
  await run(`update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`, [
    id,
    // The sheet is the file the consultant approves.
    'a'.repeat(64),
  ]);
  await run(`update grt_attachments set status = 'clean' where id = $1`, [id]);
}

async function question(subject: string, issue: boolean): Promise<string> {
  const created = await call('engineer', 'POST', `${BASE}/rfis`, {
    body: {
      subject,
      question: 'Which bracket?',
      lang: 'en',
      disciplineCode: 'ARC',
      addressedOrganisationId: IDS.consultant,
    },
  });
  expect(created.statusCode, created.body).toBe(201);
  const { id, rowVersion } = created.json<RfiDetail>();
  if (!issue) return id;
  const issued = await call('engineer', 'POST', `${BASE}/rfis/${id}/issue`, {
    version: rowVersion,
  });
  expect(issued.statusCode, issued.body).toBe(200);
  await deliver();
  return id;
}

async function rfi(who: 'rival' | 'resident', id: string): Promise<RfiDetail> {
  const response = await call(who, 'GET', `${BASE}/rfis/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RfiDetail>();
}

/** A shop drawing whose sheet the consultant has approved and nobody has published yet. */
async function approvedDrawing(): Promise<Pick<Records, 'approved' | 'drawing' | 'revision'>> {
  const drawing = await call('checker', 'POST', `${BASE}/drawings`, {
    body: { titleEn: 'Grid', disciplineCode: 'ARC', drawingType: 'shop_drawing' },
  });
  expect(drawing.statusCode, drawing.body).toBe(201);
  const { id: drawingId, ref } = drawing.json<{ id: string; ref: string }>();
  const workPackage = await seedWorkPackage(run, {
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    userId: userOf('engineer'),
  });
  const created = await call('engineer', 'POST', `${BASE}/submittals`, {
    body: {
      kind: 'shop_drawing',
      titleEn: 'Grid setting out',
      disciplineCode: 'ARC',
      wbsNodeId: workPackage,
      drawingRef: ref,
    },
  });
  expect(created.statusCode, created.body).toBe(201);
  const { id: approved, revisionId } = created.json<SubmittalDetail>();
  for (const role of ['primary', 'compliance_statement', 'supporting']) {
    const { rowVersion } = await read('engineer', approved);
    const named = await call(
      'engineer',
      'PUT',
      `${BASE}/submittals/${approved}/files/${await uploaded(revisionId)}`,
      { body: { role }, version: rowVersion },
    );
    expect(named.statusCode, named.body).toBe(200);
  }
  const submitted = await call('engineer', 'POST', `${BASE}/submittals/${approved}/submit`, {
    version: (await read('engineer', approved)).rowVersion,
  });
  expect(submitted.statusCode, submitted.body).toBe(200);
  await deliver();
  await decide('checker', approved, { outcome: 'approved' });
  await deliver();
  const revision = await call('checker', 'POST', `${BASE}/drawings/${drawingId}/revisions`, {
    body: { reasonForIssue: 'First issue', sourceSubmittalRevisionId: revisionId },
  });
  expect(revision.statusCode, revision.body).toBe(201);
  const id = revision.json<{ id: string }>().id;
  await stored(id);
  await decide('resident', approved, { outcome: 'approved' });
  await deliver();
  return { approved, drawing: drawingId, revision: id };
}

/** The database never moves the host mark or a party type once set, so triggers are off. */
async function hostedByTheConsultantWithASecondMainContractor(): Promise<void> {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    await client.query(`update participants set is_host = (organisation_id = $1)`, [
      IDS.consultant,
    ]);
    await client.query(
      `update participants set party_type = 'main_contractor' where organisation_id = $1`,
      [SECOND_CONTRACTOR],
    );
    await client.query(`update organisations set party_types = '{main_contractor}' where id = $1`, [
      SECOND_CONTRACTOR,
    ]);
    await client.query(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       select tenant_id, project_member_id, added.role, abac_conditions
         from project_member_roles,
           (values ('site_engineer')) as added (role)
        where project_member_id in (select id from project_members where user_id = $1)`,
      [userOf('rival')],
    );
  } finally {
    await client.query(`set session_replication_role = origin`);
    client.release();
  }
}

beforeAll(async () => {
  await startWorld();
  await join('lead');
  await join('rivalManager');
  const returned = await sent();
  await decide('checker', returned, { outcome: 'approved' });
  await deliver();
  await decide('resident', returned, {
    outcome: 'revise_and_resubmit',
    comment: 'Send the test report.',
  });
  await deliver();
  const drawing = await approvedDrawing();
  const answered = await question('Facade bracket', true);
  const open = await rfi('resident', answered);
  const answer = await call('resident', 'POST', `${BASE}/rfis/${answered}/answer`, {
    version: open.rowVersion,
    body: { body: 'Type B.', lang: 'en' },
  });
  expect(answer.statusCode, answer.body).toBe(200);
  await deliver();
  const draft = await question('Stair core', false);
  held = { returned, answered, draft, ...drawing };
  await hostedByTheConsultantWithASecondMainContractor();
  const { rows } = await run<{ id: string }>(
    `select id from participants where organisation_id = $1 and project_id = $2`,
    [IDS.contractor, IDS.projectA1],
  );
  const removed = await call('lead', 'POST', `${BASE}/participants/${rows[0]?.id}/removal`, {
    body: { reason: 'Left the project.', handOverTo: SECOND_CONTRACTOR },
  });
  expect(removed.statusCode, removed.body).toBe(200);
  await deliver();
});

afterAll(stopWorld);

describe('the receiver of a hand-over', () => {
  it('owns the rows it was given, and nothing else of them changed', async () => {
    for (const table of [
      'drawings',
      'drawing_revisions',
      'submittals',
      'submittal_revisions',
      'rfis',
    ]) {
      const { rows } = await run<{ left: string }>(
        `select count(*) as left from ${table} where owner_org_id = $1`,
        [IDS.contractor],
      );
      expect(rows[0]?.left, table).toBe('0');
    }
    const { rows } = await run<{ created_by: string }>(
      `select created_by from rfis where id = $1`,
      [held.answered],
    );
    expect(rows[0]?.created_by).toBe(userOf('engineer'));
  });

  it('publishes the drawing it was given and starts its next revision', async () => {
    const at = `${BASE}/drawings/${held.drawing}/revisions/${held.revision}`;
    const shared = await call('rival', 'POST', `${at}/share`, {
      body: { recipientOrgIds: [IDS.consultant] },
      version: 1,
    });
    expect(shared.statusCode, shared.body).toBe(200);
    const published = await call('rival', 'POST', `${at}/publish`, { version: 2 });
    expect(published.statusCode, published.body).toBe(200);
    const next = await call('rival', 'POST', `${BASE}/drawings/${held.drawing}/revisions`, {
      body: { reasonForIssue: 'Second issue' },
    });
    expect(next.statusCode, next.body).toBe(201);
    const seen = await call('rival', 'GET', `${BASE}/drawings/${held.drawing}`);
    expect(seen.json<DrawingDetail>()).toMatchObject({ originatorOrgId: SECOND_CONTRACTOR });
  });

  it('sends a returned submittal again as its own, and the consultant decides it', async () => {
    await sendNextRevision(held.returned, 'rival');
    await deliver();
    await decide('rivalManager', held.returned, { outcome: 'approved' });
    await deliver();
    await decide('resident', held.returned, { outcome: 'approved' });
    await deliver();
    expect((await read('rival', held.returned)).state).toBe('approved');
  });

  it('closes an answered request and sends a draft one', async () => {
    const answered = await rfi('rival', held.answered);
    const closed = await call('rivalManager', 'POST', `${BASE}/rfis/${held.answered}/close`, {
      version: answered.rowVersion,
    });
    expect(closed.statusCode, closed.body).toBe(200);
    const draft = await rfi('rival', held.draft);
    const issued = await call('rival', 'POST', `${BASE}/rfis/${held.draft}/issue`, {
      version: draft.rowVersion,
    });
    expect(issued.statusCode, issued.body).toBe(200);
  });

  it('gives a company that joins later what the company that left had published', async () => {
    const joined = randomUUID();
    const participantId = randomUUID();
    await run(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, 'Second opinion', '{pmc}')`,
      [joined, IDS.tenantA],
    );
    await run(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status,
         access_mode)
       values ($1, $2, $3, $4, 'pmc', 'active', 'user')`,
      [participantId, IDS.tenantA, IDS.projectA1, joined],
    );
    const keys = new InMemoryEventKeys();
    keys.rotateTo('k1');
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
      actor: { type: 'user', id: userOf('lead') },
      payload: { participant_id: participantId, organisation_id: joined },
    });

    await runConsumerDelivery(
      { database: fixture.database, keys: keys.verifyOnly(), clock: systemClock, logger },
      consumer,
      envelope,
    );

    const { rows } = await run<{ grant_role: string }>(
      `select g.grant_role from record_party_grant g
         join submittal_revisions r on r.id = g.record_id
        where r.submittal_id = $1 and g.org_id = $2`,
      [held.approved, joined],
    );
    expect(rows).toHaveLength(1);
  });
});

describe('who may change the company of a record', () => {
  // The guard's own words: a key or a policy refusing for another reason would prove nothing here.
  it.each([
    ['drawings', /originator of a drawing never changes/],
    ['drawing_revisions', /never changes|cannot move or change/],
    ['submittals', /owner and kind of a numbered submittal cannot change/],
    ['submittal_revisions', /stays with its submittal, owner and number/],
    ['rfis', /cannot change/],
  ])('not the application, on %s, even for a record of its own', async (table, refusal) => {
    const change = asCompany(SECOND_CONTRACTOR, (tx) =>
      tx.execute(
        sql.raw(
          `update ${table} set owner_org_id = '${IDS.consultant}'
            where owner_org_id = '${SECOND_CONTRACTOR}'`,
        ),
      ),
    );

    await expect(change).rejects.toMatchObject({
      cause: { message: expect.stringMatching(refusal) as string },
    });
  });

  it('the hand-over changes that one column and nothing else', async () => {
    const { rows } = await run<{ table_name: string; column_name: string }>(
      `select table_name, column_name from information_schema.column_privileges
        where grantee = 'pm_grant_definer' and privilege_type = 'UPDATE'
          and table_name = any($1) order by table_name, column_name`,
      [['drawings', 'drawing_revisions', 'submittals', 'submittal_revisions', 'rfis']],
    );
    expect(rows.map((row) => `${row.table_name}.${row.column_name}`)).toEqual([
      'drawing_revisions.owner_org_id',
      'drawings.owner_org_id',
      'rfis.owner_org_id',
      'submittal_revisions.owner_org_id',
      'submittals.owner_org_id',
    ]);
  });
});
