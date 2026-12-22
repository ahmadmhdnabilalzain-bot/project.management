import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  actor,
  type ActorContext,
  createHarness,
  grant,
  type Harness,
  IDS,
  inScope,
  seedWorld,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

/** The GRT evidence tables of a signature: who sees a row, and that no row ever changes. */
let postgres: WorkflowPostgres;
let harness: Harness;

const RECORD_TYPE = 'submittal';
const hex = 'a'.repeat(64);
const TABLES = [
  'grt_signature_challenge',
  'grt_signed_subject',
  'grt_signature_event',
  'grt_signature_supersession',
] as const;
const EVIDENCE = TABLES.slice(1);

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
});

afterAll(async () => {
  await postgres.stop();
});

/** A record the contractor and the consultant hold, and not the client. */
async function newRecord(): Promise<string> {
  const id = randomUUID();
  await grant(postgres, RECORD_TYPE, id, IDS.orgContractor);
  await grant(postgres, RECORD_TYPE, id, IDS.orgConsultant);
  return id;
}

interface Signed {
  readonly recordId: string;
  readonly subjectId: string;
  readonly eventId: string;
}

async function insertSignature(
  recordId: string,
  options: { prev?: string | null; evidence?: string; subjectId?: string } = {},
): Promise<Signed> {
  const subjectId = options.subjectId ?? randomUUID();
  const eventId = randomUUID();
  await inScope(harness, actor.reviewer, async (tx) => {
    if (options.subjectId === undefined) {
      await tx.execute(sql`insert into grt_signed_subject
        (id, tenant_id, project_id, record_type, record_id, record_version,
         snapshot_schema_version, snapshot, snapshot_sha256, attachment_manifest)
        values (${subjectId}, ${IDS.tenantA}, ${IDS.projectA1}, ${RECORD_TYPE}, ${recordId},
          1, 1, '\x01'::bytea, ${hex}, '[]')`);
    }
    await tx.execute(sql`insert into grt_signature_event
      (id, tenant_id, project_id, kind, level, subject_id, record_type, record_id,
       signer_user_id, signer_org_id, role_key, idp_issuer, idp_sub, intent_code, intent_version,
       statement_json, statement_sha256, signed_at, auth_time, acr, issuer_class, channel,
       ua_class, sid_hash, signer_snapshot_enc, mark_kind, prev_evidence_sha256, evidence_sha256,
       seal_kid, seal_signature, challenge_id, columns_hmac)
      values (${eventId}, ${IDS.tenantA}, ${IDS.projectA1}, 'signature', 'basic', ${subjectId},
        ${RECORD_TYPE}, ${recordId}, ${IDS.userReviewer}, ${IDS.orgConsultant}, 'resident_engineer',
        'https://id.example', 'sub-1', 'approve_record', 1, '\x01'::bytea, ${hex}, now(), now(),
        'pm-password', 'platform', 'web_bff', 'other', ${hex}, '\x01'::bytea, 'none',
        ${options.prev ?? null}, ${options.evidence ?? hex}, 'kid-1', '\x01'::bytea,
        ${randomUUID()}, '{}')`);
  });
  return { recordId, subjectId, eventId };
}

const count = (who: ActorContext, table: string, recordId: string) =>
  inScope(harness, who, async (tx) => {
    const result = await tx.execute(
      sql`select count(*)::int as n from ${sql.identifier(table)} where record_id = ${recordId}`,
    );
    return (result.rows[0] as { n: number }).n;
  });

/** The database error behind a failed statement. */
async function refusal(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    let cause = error as Error;
    while (cause.cause instanceof Error) cause = cause.cause;
    return cause.message;
  }
  throw new Error('expected the database to refuse');
}

describe('who sees signature evidence', () => {
  it('shows it to the companies that hold the record and to nobody else', async () => {
    const { recordId } = await insertSignature(await newRecord());
    const client = { ...actor.author, organisationId: IDS.orgClient };
    expect(await count(actor.author, 'grt_signature_event', recordId)).toBe(1);
    expect(await count(client, 'grt_signature_event', recordId)).toBe(0);
    expect(await count(client, 'grt_signed_subject', recordId)).toBe(0);
  });

  it('takes no evidence for a record the writer does not hold', async () => {
    const recordId = randomUUID();
    await grant(postgres, RECORD_TYPE, recordId, IDS.orgContractor);
    expect(await refusal(insertSignature(recordId))).toMatch(/row-level security/);
  });
});

describe('signature evidence never changes', () => {
  let signed: Signed;
  beforeAll(async () => {
    signed = await insertSignature(await newRecord());
    const next = await insertSignature(signed.recordId, {
      prev: hex,
      evidence: 'b'.repeat(64),
      subjectId: signed.subjectId,
    });
    await inScope(harness, actor.reviewer, (tx) =>
      tx.execute(sql`insert into grt_signature_supersession
        (id, tenant_id, project_id, signature_event_id, record_type, record_id,
         superseded_by_event_id)
        values (${randomUUID()}, ${IDS.tenantA}, ${IDS.projectA1}, ${signed.eventId},
          ${RECORD_TYPE}, ${signed.recordId}, ${next.eventId})`),
    );
  });

  it.each(EVIDENCE)(
    'refuses an update, a delete and a truncate of %s, even by its owner',
    async (table) => {
      for (const statement of [
        `update ${table} set record_type = record_type`,
        `delete from ${table}`,
        `truncate ${table} cascade`,
      ]) {
        expect(await refusal(postgres.adminPool.query(statement)), statement).toMatch(
          /append-only/,
        );
      }
    },
  );

  it.each(EVIDENCE)('gives the runtime role no right to change %s', async (table) => {
    const { rows } = await postgres.adminPool.query<{ may: boolean }>(
      `select has_table_privilege('pm_app', $1, 'UPDATE, DELETE, TRUNCATE') as may`,
      [table],
    );
    expect(rows[0]?.may).toBe(false);
  });

  it('lets the runtime role only consume a challenge', async () => {
    const { rows } = await postgres.adminPool.query<{ column_name: string }>(
      `select column_name from information_schema.column_privileges
        where grantee = 'pm_app' and table_name = 'grt_signature_challenge'
          and privilege_type = 'UPDATE' order by column_name`,
    );
    expect(rows.map((row) => row.column_name)).toEqual(['consumed_at', 'consumed_by_event_id']);
  });
});

describe('one chain per record', () => {
  it('has one first signature, and one signature after each', async () => {
    const first = await insertSignature(await newRecord());
    const again = insertSignature(first.recordId, { evidence: 'b'.repeat(64) });
    expect(await refusal(again)).toMatch(/grt_signature_event_chain_uq/);
    await insertSignature(first.recordId, { prev: hex, evidence: 'b'.repeat(64) });
    const fork = insertSignature(first.recordId, { prev: hex, evidence: 'c'.repeat(64) });
    expect(await refusal(fork)).toMatch(/grt_signature_event_chain_uq/);
  });

  it('keeps a signature and its snapshot on the same record', async () => {
    const { subjectId } = await insertSignature(await newRecord());
    const other = insertSignature(await newRecord(), { subjectId });
    expect(await refusal(other)).toMatch(/grt_signature_event_subject_fk/);
  });
});
