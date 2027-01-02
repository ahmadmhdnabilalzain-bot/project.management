/**
 * Who sees a submittal without having a step of it (ledger L-083): the developer and every
 * consultant office of the project, from the moment it reaches the consultant's side. Real
 * sessions, the real application, real row security.
 */
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { SubmittalDetail } from '@pm/contracts';
import { sql, type SQL } from 'drizzle-orm';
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
    await addCompany(orgId, 'Joined Meanwhile', 'pmc');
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
    ['pmc', 'copy'],
    ['mep_consultant', undefined],
    ['design_subconsultant', undefined],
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
    const participantId = await addCompany(orgId, 'Twice', 'lead_consultant');

    await activated(orgId, participantId);
    const after = await holders(id);
    await activated(orgId, participantId);

    expect(await holders(id)).toEqual(after);
  });
});

/** A design office that answers for the trade with this code on the project. */
async function designOffice(tradeCode: string, partyType = 'mep_consultant') {
  const orgId = randomUUID();
  const participantId = await addCompany(orgId, `Designers ${orgId}`, partyType);
  const { rows } = await run<{ id: string }>(
    `insert into trade (tenant_id, code, name_en, name_ar, status)
     values ($1, $2, $2, $2, 'active')
     on conflict (tenant_id, code) do update set code = excluded.code returning id`,
    [IDS.tenantA, tradeCode],
  );
  await run(
    `insert into responsibility_rows (tenant_id, project_id, owner_org_id, kind, trade_id,
       responsible_participant_id)
     values ($1, $2, $3, 'default_reviewer', $4, $5)
     `,
    [IDS.tenantA, IDS.projectA1, IDS.client, rows[0]?.id, participantId],
  );
  return { orgId, participantId };
}

async function retireTradeAnswers(): Promise<void> {
  await run(
    `update responsibility_rows set status = 'retired', retired_reason = 'The test is over.'
      where status = 'active'`,
  );
}

describe('a design office, which may be the contractor’s own', () => {
  it.each(['mep_consultant', 'design_subconsultant'])(
    'reads the trade it answers for, and no other (%s)',
    async (partyType) => {
      const answering = await designOffice('arc', partyType);
      const other = await designOffice('str', partyType);

      const id = await reachedConsultant();

      expect(await holds(id, answering.orgId)).toBe('copy');
      expect(await holds(id, other.orgId)).toBeUndefined();
      await retireTradeAnswers();
    },
  );

  it('is given its trade when it becomes active, and nothing without one', async () => {
    const id = await reachedConsultant();
    const answering = await designOffice('arc');

    await activated(answering.orgId, answering.participantId);

    expect(await holds(id, answering.orgId)).toBe('copy');
    await retireTradeAnswers();
  });
});

/** Runs one statement as the company's own scoped transaction and takes it back. */
async function attempt(orgId: string, statement: SQL): Promise<number | string> {
  const takeBack = new Error('taken back');
  let changed = -1;
  try {
    await fixture.asParty(orgId, async (tx) => {
      changed = (await tx.execute(statement)).rowCount ?? 0;
      throw takeBack;
    });
  } catch (error) {
    if (changed >= 0) return changed;
    let cause: unknown = error;
    while (cause instanceof Error) {
      if ('code' in cause && typeof cause.code === 'string') return cause.code;
      cause = cause.cause;
    }
    throw error;
  }
  throw new Error('The statement was not taken back.');
}

const REFUSED = '42501';

describe('what a company may do to the rows themselves', () => {
  const WRITERS = [IDS.contractor, IDS.consultant];
  const READERS = [IDS.client, SUPERVISOR];

  it('lets a company that holds a copy change and remove nothing', async () => {
    const id = await reachedConsultant();
    const { revisionId } = await read('engineer', id);
    const updates = [
      sql`update submittals set updated_at = now() where id = ${id}`,
      sql`update submittal_revisions set updated_at = now() where id = ${revisionId}`,
      sql`update submittal_review_steps set code_letter = code_letter
          where submittal_revision_id = ${revisionId} and step_key = 'consultantReview'`,
      sql`update grt_workflow_instance set row_version = row_version where record_id = ${id}`,
      sql`update grt_workflow_step set row_version = row_version where record_id = ${id}`,
    ];
    const addStep = (orgId: string) =>
      sql`insert into submittal_review_steps (tenant_id, project_id, submittal_revision_id,
            workflow_step_id, step_key, stage_index, organisation_id)
          values (${IDS.tenantA}, ${IDS.projectA1}, ${revisionId}, gen_random_uuid(),
            'consultantReview', 9, ${orgId})`;

    for (const orgId of WRITERS) {
      for (const [at, update] of updates.entries()) {
        const changed = await attempt(orgId, update);
        expect([at, typeof changed === 'number' && changed > 0 ? 'ok' : changed]).toEqual([
          at,
          'ok',
        ]);
      }
      expect(await attempt(orgId, addStep(orgId))).toBe(1);
    }
    for (const orgId of READERS) {
      for (const update of updates) expect(await attempt(orgId, update)).toBe(REFUSED);
      expect(await attempt(orgId, addStep(orgId))).toBe(REFUSED);
    }
  });

  it('lets a company that holds a copy change and remove no file', async () => {
    // A draft, where the originator may still change its files: a reader given a copy of it may not.
    const made = await call('engineer', 'POST', `${BASE}/submittals`, {
      body: { kind: 'mas', titleEn: 'Stone with a file', disciplineCode: 'ARC' },
    });
    const { id, revisionId } = made.json<SubmittalDetail>();
    const attachmentId = randomUUID();
    await run(
      `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
         uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
         storage_key)
       values ($1, $2, $3, 'submittal_revision', $4, $5, $6, 'a.pdf', 'application/pdf', 10, $7)`,
      [
        attachmentId,
        IDS.tenantA,
        IDS.projectA1,
        revisionId,
        IDS.contractor,
        userOf('engineer'),
        `t/${IDS.tenantA}/${IDS.projectA1}/stored/protected-${attachmentId}`,
      ],
    );
    await run(
      `insert into submittal_files (tenant_id, project_id, submittal_revision_id, attachment_id,
         role, created_by) values ($1, $2, $3, $4, 'datasheet', $5)`,
      [IDS.tenantA, IDS.projectA1, revisionId, attachmentId, userOf('engineer')],
    );
    await run(
      `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
         grant_role, granted_by_org_id)
       values ($1, $2, 'submittal', $3, $5, 'copy', $6),
         ($1, $2, 'submittal_revision', $4, $5, 'copy', $6)`,
      [IDS.tenantA, IDS.projectA1, id, revisionId, IDS.client, IDS.contractor],
    );
    const update = sql`update submittal_files set role = role
      where submittal_revision_id = ${revisionId}`;
    const remove = sql`delete from submittal_files where submittal_revision_id = ${revisionId}`;

    expect(await attempt(IDS.contractor, update)).toBe(1);
    expect(await attempt(IDS.client, update)).toBe(REFUSED);
    expect(await attempt(IDS.client, remove)).toBe(0);
    expect(await attempt(IDS.contractor, remove)).toBe(1);
  });

  it('gives the row of the contractor’s own check to the contractor alone', async () => {
    const id = await reachedConsultant();
    const { revisionId } = await read('engineer', id);
    const stepsOf = (orgId: string) =>
      fixture.asParty(orgId, async (tx) => {
        const { rows } = await tx.execute<{ step_key: string }>(
          sql`select step_key from submittal_review_steps
              where submittal_revision_id = ${revisionId} order by stage_index`,
        );
        return rows.map((row) => row.step_key);
      });

    expect(await stepsOf(IDS.contractor)).toEqual(['contractorCheck', 'consultantReview']);
    for (const orgId of [IDS.consultant, ...READERS]) {
      expect(await stepsOf(orgId)).toEqual(['consultantReview']);
    }
    expect(await stepsOf(SECOND_CONTRACTOR)).toEqual([]);
  });

  it('gives the decision of that check to no company that only holds a copy', async () => {
    const id = await reachedConsultant();
    const decisionsOf = (orgId: string) =>
      fixture.asParty(orgId, async (tx) => {
        const { rows } = await tx.execute<{ step_key: string }>(
          sql`select step_key from grt_workflow_decision where record_id = ${id}`,
        );
        return rows.map((row) => row.step_key);
      });

    expect(await decisionsOf(IDS.contractor)).toEqual(['contractorCheck']);
    expect(await decisionsOf(IDS.consultant)).toEqual(['contractorCheck']);
    for (const orgId of [IDS.client, SUPERVISOR]) {
      expect(await decisionsOf(orgId)).toEqual([]);
    }
  });

  it('holds for every table that hangs on a submittal, and for its approval', async () => {
    const { rows } = await run<{ relname: string; policies: string }>(
      `select c.relname, count(p.polname) filter (where p.polname like 'grt_copy_%'
           and not p.polpermissive) as policies
         from pg_class c
         join pg_trigger t on t.tgrelid = c.oid
           and t.tgname in ('grt_originator_required', 'grt_child_of')
           and encode(t.tgargs, 'escape') like 'submittal%'
         left join pg_policy p on p.polrelid = c.oid
        group by c.relname, t.tgname
       union all
       select c.relname, count(p.polname) filter (where p.polname like 'grt_copy_%'
           and not p.polpermissive)
         from pg_class c left join pg_policy p on p.polrelid = c.oid
        where c.relname like 'grt_workflow_%' and c.relkind = 'r'
        group by c.relname`,
    );

    expect(rows.map((row) => row.relname).sort()).toEqual([
      'grt_workflow_decision',
      'grt_workflow_instance',
      'grt_workflow_step',
      'grt_workflow_timer',
      'markup_annotations',
      'markup_layers',
      'review_comments',
      'submittal_comparison_snapshots',
      'submittal_files',
      'submittal_offer_certificates',
      'submittal_offer_values',
      'submittal_offers',
      'submittal_point_answers',
      'submittal_point_verdicts',
      'submittal_precheck_results',
      'submittal_review_steps',
      'submittal_revisions',
      'submittals',
    ]);
    expect(rows.filter((row) => Number(row.policies) !== 3)).toEqual([]);
  });

  it('gives the company of a step the step’s grant when it held a copy', async () => {
    const id = await sent();
    const { revisionId } = await read('engineer', id);
    await run(
      `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
         grant_role, granted_by_org_id)
       values ($1, $2, 'submittal', $3, $5, 'copy', $6),
         ($1, $2, 'submittal_revision', $4, $5, 'copy', $6)`,
      [IDS.tenantA, IDS.projectA1, id, revisionId, IDS.consultant, IDS.contractor],
    );

    await passCheck(id);

    expect(await holds(id, IDS.consultant)).toBe('reviewer');
    expect(await holds(revisionId, IDS.consultant)).toBe('reviewer');
    await decide('resident', id, { outcome: 'approved' });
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
  const MIGRATION = new URL('../../drizzle/0084_p_readers.sql', import.meta.url);

  /** The part of the draft that writes rows; the rest of it makes objects, and runs once. */
  async function migrate(): Promise<void> {
    const [, data = ''] = readFileSync(MIGRATION, 'utf8').split('-- Data. ');
    const statements = `-- ${data}`.split('--> statement-breakpoint');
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
          'submittal_revisions', 'submittal_review_steps', 'responsibility_rows', 'trade')`,
    );
    expect(forced.rows[0]?.n).toBe('0');
  });

  /** Every record there is now: each submittal and each of its revisions. */
  const records = async () =>
    (
      await run<{ id: string }>(
        `select id from submittals union all select id from submittal_revisions`,
      )
    ).rows.map((row) => row.id);
  const copies = async (ids: readonly string[]) =>
    (
      await run(
        `select record_type, record_id, org_id, granted_by_org_id from record_party_grant
          where grant_role = 'copy' and record_id = any($1::uuid[])
          order by record_type, record_id, org_id`,
        [ids],
      )
    ).rows;
  const removeCopies = () => run(`delete from record_party_grant where grant_role = 'copy'`);

  /** A submittal in each place its life can stand. */
  async function histories(): Promise<void> {
    await join('manager');
    const made = await call('engineer', 'POST', `${BASE}/submittals`, {
      body: { kind: 'mas', titleEn: 'Draft only', disciplineCode: 'ARC' },
    });
    expect(made.statusCode, made.body).toBe(201);
    await sent();
    const returnedByCheck = await sent();
    await decide('checker', returnedByCheck, {
      outcome: 'revise_and_resubmit',
      comment: INTERNAL_COMMENT,
    });
    await reachedConsultant();
    for (const outcome of ['approved', 'approved_with_comments', 'rejected']) {
      await decide('resident', await reachedConsultant(), { outcome, comment: COMMENT });
    }
    const withdrawn = await reachedConsultant();
    const response = await call('manager', 'POST', `${BASE}/submittals/${withdrawn}/withdraw`, {
      body: { reason: 'The supplier changed.' },
      version: (await read('manager', withdrawn)).rowVersion,
    });
    expect(response.statusCode, response.body).toBe(200);
    const revised = await reachedConsultant();
    await decide('resident', revised, { outcome: 'revise_and_resubmit', comment: COMMENT });
    await deliver();
    await sendNextRevision(revised);
    await deliver();
  }

  it('gives back what the running system gave, for every history', async () => {
    const earlier = new Set(await records());
    await histories();
    const made = (await records()).filter((id) => !earlier.has(id));
    const given = await copies(made);
    expect(given.length).toBeGreaterThan(0);
    await removeCopies();

    await migrate();

    expect(await copies(made)).toEqual(given);
  });

  it('passes nothing on for a sender that is suspended', async () => {
    const id = await reachedConsultant();
    await removeCopies();
    const status = (value: string) =>
      run(`update participants set status = $2 where organisation_id = $1`, [
        IDS.contractor,
        value,
      ]);

    await status('suspended');
    await migrate();
    expect(await holds(id, IDS.client)).toBeUndefined();

    await status('active');
    await migrate();
    expect(await holds(id, IDS.client)).toBe('copy');
  });
});
