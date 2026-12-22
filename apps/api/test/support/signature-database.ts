import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll } from 'vitest';
import {
  buildEvidence,
  createSealKey,
  type Evidence,
  type EvidenceOptions,
  storeEvidence,
} from './signature-evidence.js';
import {
  actor,
  type ActorContext,
  createHarness,
  grant,
  type Harness,
  IDS,
  inScope,
  seedWorld,
} from './workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './workflow-postgres.js';

/** The database, records and writes that the signature table tests share. */
export let postgres: WorkflowPostgres;
export let harness: Harness;

export const key = createSealKey('kid-1');
export const hex = 'a'.repeat(64);
export const RECORD_TYPE = 'submittal';

/** Call once per test file: starts the database with the world and one seal key. */
export function useSignatureDatabase(): void {
  beforeAll(async () => {
    postgres = await startWorkflowPostgres();
    await seedWorld(postgres);
    harness = createHarness(postgres);
    await postgres.adminPool.query(
      `insert into signature_key (tenant_id, purpose, epoch, kid, alg, public_key, provider_ref)
     values ($1, 'signature.seal', 1, $2, 'EdDSA', $3, 'development')`,
      [IDS.tenantA, key.kid, key.publicKeyX],
    );
  });

  afterAll(async () => {
    await postgres.stop();
  });
}

/** A record the consultant and the contractor both hold. */
export async function newRecord(): Promise<string> {
  const recordId = randomUUID();
  await grant(postgres, RECORD_TYPE, recordId, IDS.orgConsultant);
  await grant(postgres, RECORD_TYPE, recordId, IDS.orgContractor);
  return recordId;
}

export async function sign(
  options: Omit<EvidenceOptions, 'key'>,
  who: ActorContext = actor.reviewer,
): Promise<Evidence> {
  const evidence = await buildEvidence({ key, ...options });
  await inScope(harness, who, (tx) => storeEvidence(tx, evidence));
  return evidence;
}

export const signedOnce = async () => sign({ recordId: await newRecord() });

/** The database error behind a failed statement, or an empty string when it succeeded. */
export async function refusal(run: Promise<unknown>): Promise<string> {
  try {
    await run;
    return '';
  } catch (error) {
    const cause = (error as { cause?: unknown }).cause ?? error;
    return (cause as Error).message;
  }
}

export const count = (who: ActorContext, table: string, recordId: string) =>
  inScope(harness, who, async (tx) => {
    const result = await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from ${sql.identifier(table)} where record_id = ${recordId}`,
    );
    return result.rows[0]?.n;
  });

export const supersede = (
  who: ActorContext,
  recordId: string,
  eventId: string,
  byEventId: string,
) =>
  inScope(harness, who, (tx) =>
    tx.execute(sql`insert into grt_signature_supersession
      (id, tenant_id, project_id, signature_event_id, record_type, record_id,
       superseded_by_event_id, at)
      values (${randomUUID()}, ${IDS.tenantA}, ${IDS.projectA1}, ${eventId}, ${RECORD_TYPE},
        ${recordId}, ${byEventId}, '2001-01-01T00:00:00Z')`),
  );

export async function askChallenge(
  recordId: string,
  change: { orgId?: string; sid?: string; expiresIn?: string; createdAt?: string } = {},
) {
  const id = randomUUID();
  await inScope(harness, actor.reviewer, (tx) =>
    tx.execute(sql`insert into grt_signature_challenge
      (id, tenant_id, project_id, record_type, record_id, user_id, org_id, sid_hash,
       expected_version, subject_sha256, context, intent_code, intent_version, expires_at,
       created_at)
      values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${RECORD_TYPE}, ${recordId},
        ${IDS.userReviewer}, ${change.orgId ?? IDS.orgConsultant}, ${change.sid ?? hex}, 1,
        ${hex}, '{}', 'approve_record', 1,
        clock_timestamp() + ${change.expiresIn ?? '5 minutes'}::interval,
        ${change.createdAt ?? '2001-01-01T00:00:00Z'})`),
  );
  return id;
}

/** Consumes a challenge as `who`; the number of rows that changed. */
export const consume = (who: ActorContext, id: string) =>
  inScope(harness, who, async (tx) => {
    const result = await tx.execute(
      sql`update grt_signature_challenge set consumed_at = now(),
          consumed_by_event_id = ${randomUUID()} where id = ${id}`,
    );
    return result.rowCount;
  });

export const EVIDENCE_TABLES = [
  'grt_signed_subject',
  'grt_signature_event',
  'grt_signature_supersession',
  'prv_signature_detail',
] as const;
