import { parseStatement } from '@pm/signature-core';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { auditEvents } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { prvSignatureDetail } from './signature-detail.schema.js';
import {
  grtSignatureChallenge,
  grtSignatureEvent,
  grtSignedSubject,
} from './signature-evidence.schema.js';

/** The events that prove a person signed in (ADR-0011): a step-up, or a login still fresh. */
const SIGN_IN_EVENTS = ['auth.stepup.reauthenticated', 'auth.login.success'];

export type ChallengeRow = typeof grtSignatureChallenge.$inferSelect;

/** The challenge, held until the transaction ends, so that two commits cannot both use it. */
export async function lockChallenge(
  tx: TenantTransaction,
  challengeId: string,
): Promise<ChallengeRow | undefined> {
  const [row] = await tx
    .select()
    .from(grtSignatureChallenge)
    .where(eq(grtSignatureChallenge.id, challengeId))
    .for('update');
  return row;
}

export async function databaseNow(tx: TenantTransaction): Promise<Date> {
  const result = await tx.execute<{ now: string }>(
    sql`select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as now`,
  );
  const now = result.rows[0]?.now;
  if (now === undefined) throw new Error('The database gave no time.');
  return new Date(now);
}

/** Whether the tenant's audit chain holds this person's sign-in under this event id. */
export async function signInIsAudited(
  tx: TenantTransaction,
  eventId: string,
  userId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ seq: auditEvents.seq })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.recordType, 'auth_event'),
        eq(auditEvents.recordId, eventId),
        eq(auditEvents.actorId, userId),
        inArray(auditEvents.action, SIGN_IN_EVENTS),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** The last link of the record's chain, which the next signature names. */
export async function latestSignatureOf(
  tx: TenantTransaction,
  record: { readonly recordType: string; readonly recordId: string },
): Promise<{ signedAt: Date; evidenceSha256: string } | undefined> {
  const [row] = await tx
    .select({
      signedAt: grtSignatureEvent.signedAt,
      evidenceSha256: grtSignatureEvent.evidenceSha256,
    })
    .from(grtSignatureEvent)
    .where(
      and(
        eq(grtSignatureEvent.recordType, record.recordType),
        eq(grtSignatureEvent.recordId, record.recordId),
      ),
    )
    .orderBy(desc(grtSignatureEvent.signedAt))
    .limit(1);
  return row;
}

export interface SignatureRows {
  readonly subject: typeof grtSignedSubject.$inferInsert;
  readonly event: typeof grtSignatureEvent.$inferInsert;
  readonly detail: typeof prvSignatureDetail.$inferInsert;
}

/** Writes one signature and uses up its challenge. The database checks each row against the seal. */
export async function insertSignature(tx: TenantTransaction, rows: SignatureRows): Promise<void> {
  await tx.insert(grtSignedSubject).values(rows.subject);
  await tx.insert(grtSignatureEvent).values(rows.event);
  await tx.insert(prvSignatureDetail).values(rows.detail);
  await tx
    .update(grtSignatureChallenge)
    .set({ consumedAt: sql`clock_timestamp()`, consumedByEventId: rows.event.id })
    .where(eq(grtSignatureChallenge.id, rows.event.challengeId));
}

/** Whether this person signed this step in this cycle already. A record outside a step has none. */
export async function hasSignedStep(
  tx: TenantTransaction,
  record: { readonly recordType: string; readonly recordId: string },
  userId: string,
  at: { readonly stepId: string | null; readonly cycle: number | null },
): Promise<boolean> {
  if (at.stepId === null) return false;
  const rows = await tx
    .select({ statement: grtSignatureEvent.statement })
    .from(grtSignatureEvent)
    .where(
      and(
        eq(grtSignatureEvent.recordType, record.recordType),
        eq(grtSignatureEvent.recordId, record.recordId),
        eq(grtSignatureEvent.signerUserId, userId),
      ),
    );
  return rows.some(({ statement }) => {
    const { context } = parseStatement(JSON.parse(statement.toString('utf8')));
    return context.stepId === at.stepId && context.cycle === at.cycle;
  });
}
