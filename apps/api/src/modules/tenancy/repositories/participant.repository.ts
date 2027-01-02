import { Injectable } from '@nestjs/common';
import type { Participant, ParticipantStatus } from '@pm/contracts';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { participants, projects } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { requireRow } from './require-row.js';

type ParticipantRow = typeof participants.$inferSelect;

export type ParticipantFields = Pick<
  Participant,
  | 'projectId'
  | 'organisationId'
  | 'partyType'
  | 'accessMode'
  | 'specialism'
  | 'authorityKind'
  | 'contractReference'
> & {
  readonly shortCode?: Participant['shortCode'] | undefined;
  /** Set for the company that hosts the project, at creation and never after. */
  readonly isHost?: boolean;
};

export function toParticipant(row: ParticipantRow): Participant {
  return {
    id: row.id,
    tenantId: row.tenantId,
    projectId: row.projectId,
    organisationId: row.organisationId,
    partyType: row.partyType as Participant['partyType'],
    partyClass: row.partyClass as Participant['partyClass'],
    tier: row.tier as Participant['tier'],
    accessMode: row.accessMode as Participant['accessMode'],
    specialism: row.specialism as Participant['specialism'],
    authorityKind: row.authorityKind as Participant['authorityKind'],
    status: row.status as ParticipantStatus,
    invitedBy: row.invitedBy,
    contractReference: row.contractReference,
    shortCode: row.shortCode,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

/** Every method runs inside the caller's tenant transaction, so RLS scopes it. */
/** What a change of standing leaves on the appointment. Any later change clears it. */
export interface StandingNote {
  readonly reason: string | null;
  readonly suspensionId: string | null;
}

const NO_STANDING: StandingNote = { reason: null, suspensionId: null };

@Injectable()
export class ParticipantRepository {
  async insert(
    tx: TenantTransaction,
    tenantId: string,
    actorUserId: string | null,
    fields: ParticipantFields,
  ): Promise<Participant> {
    const [row] = await tx
      .insert(participants)
      .values({
        ...fields,
        tenantId,
        status: 'invited',
        invitedBy: actorUserId,
        createdBy: actorUserId,
        updatedBy: actorUserId,
      })
      .returning();
    return toParticipant(requireRow(row));
  }

  async projectExists(tx: TenantTransaction, projectId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId));
    return rows.length > 0;
  }

  async findById(tx: TenantTransaction, id: string): Promise<Participant | undefined> {
    const [row] = await tx
      .select()
      .from(participants)
      .where(and(eq(participants.id, id), isNull(participants.deletedAt)));
    return row === undefined ? undefined : toParticipant(row);
  }

  /**
   * Like `findById`, but takes `FOR SHARE` on the row so a concurrent suspend
   * or remove waits for this transaction (or, if it came first, is visible
   * here). Use it when a later write in the same transaction depends on the
   * participant staying as read.
   */
  async findByIdForShare(tx: TenantTransaction, id: string): Promise<Participant | undefined> {
    const [row] = await tx
      .select()
      .from(participants)
      .where(and(eq(participants.id, id), isNull(participants.deletedAt)))
      .for('share');
    return row === undefined ? undefined : toParticipant(row);
  }

  /**
   * Every appointment of the project, locked. What may be done to one of them can depend on the
   * others, so two such decisions wait for each other. The project's lock comes first, because a
   * row lock does not hold back an appointment that is not there yet.
   */
  async lockProject(tx: TenantTransaction, projectId: string) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`project_participants:${projectId}`}, 0))`,
    );
    return tx
      .select()
      .from(participants)
      .where(and(eq(participants.projectId, projectId), isNull(participants.deletedAt)))
      .orderBy(asc(participants.id))
      .for('update');
  }

  async listByProject(tx: TenantTransaction, projectId: string): Promise<Participant[]> {
    const rows = await tx
      .select()
      .from(participants)
      .where(and(eq(participants.projectId, projectId), isNull(participants.deletedAt)))
      .orderBy(asc(participants.createdAt), asc(participants.id));
    return rows.map(toParticipant);
  }

  /** Compare-and-set on the status the caller read, so two racing transitions cannot both win. */
  async transition(
    tx: TenantTransaction,
    id: string,
    from: ParticipantStatus,
    to: ParticipantStatus,
    actorUserId: string | null,
    standing: StandingNote = NO_STANDING,
  ): Promise<Participant | undefined> {
    const [row] = await tx
      .update(participants)
      .set({
        status: to,
        statusReason: standing.reason,
        suspensionId: standing.suspensionId,
        updatedBy: actorUserId,
        updatedAt: sql`now()`,
        version: sql`${participants.version} + 1`,
      })
      .where(
        and(eq(participants.id, id), eq(participants.status, from), isNull(participants.deletedAt)),
      )
      .returning();
    return row === undefined ? undefined : toParticipant(row);
  }
}
