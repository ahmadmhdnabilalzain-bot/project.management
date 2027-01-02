import type { AlertFacts, AlertRule, AlertSeverity, OpenAlert } from '@pm/progress';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  organisations,
  participants,
  progressAlert,
  projectMembers,
  projects,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type SubjectType = 'leaf' | 'milestone' | 'project';

/** A person seated on the project whose company signs in. */
export interface SeatedPerson {
  readonly userId: string;
  readonly organisationId: string;
}

export interface AlertRow {
  readonly id: string;
  readonly ruleKey: AlertRule;
  readonly subjectType: SubjectType;
  readonly subjectId: string;
  readonly severity: AlertSeverity;
  readonly responsibleOrgId: string | null;
  readonly facts: AlertFacts;
  readonly raisedAt: Date;
  /** The instant of the run that last had something to tell about the alert. */
  readonly notifiedAt: Date;
  readonly clearStreak: number;
  readonly lastCleanOn: string | null;
  readonly rowVersion: number;
}

export interface NewAlert {
  readonly tenantId: string;
  readonly projectId: string;
  readonly ruleKey: AlertRule;
  readonly subjectType: SubjectType;
  readonly subjectId: string;
  readonly severity: AlertSeverity;
  readonly responsibleOrgId: string | null;
  readonly facts: AlertFacts;
  readonly raisedAt: Date;
  readonly notifiedAt: Date;
}

/** The new figures of an open alert that has nothing to tell. */
export interface AlertRefresh {
  readonly id: string;
  readonly severity: AlertSeverity;
  readonly facts: AlertFacts;
  readonly responsibleOrgId: string | null;
}

export type AlertChange = Partial<{
  severity: AlertSeverity;
  state: 'cleared';
  responsibleOrgId: string | null;
  facts: AlertFacts;
  clearedAt: Date;
  notifiedAt: Date;
  clearStreak: number;
  lastCleanOn: string | null;
}>;

const row = (stored: typeof progressAlert.$inferSelect): AlertRow => ({
  ...stored,
  ruleKey: stored.ruleKey as AlertRule,
  subjectType: stored.subjectType as SubjectType,
  severity: stored.severity as AlertSeverity,
  facts: stored.facts as AlertFacts,
});

export const toOpenAlert = (alert: AlertRow): OpenAlert => ({
  id: alert.id,
  rule: alert.ruleKey,
  subjectId: alert.subjectId,
  severity: alert.severity,
  clearStreak: alert.clearStreak,
  lastCleanOn: alert.lastCleanOn,
});

/** All SQL of the delay alerts. Every method runs inside the caller's project scope. */
export class AlertRepository {
  /** One evaluator per project at a time until the transaction ends. */
  async lock(tx: TenantTransaction, projectId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`progress_alerts:${projectId}`}, 0))`,
    );
  }

  async open(tx: TenantTransaction, projectId: string): Promise<AlertRow[]> {
    const rows = await tx
      .select()
      .from(progressAlert)
      .where(and(eq(progressAlert.projectId, projectId), eq(progressAlert.state, 'open')))
      .orderBy(asc(progressAlert.raisedAt), asc(progressAlert.id));
    return rows.map(row);
  }

  async find(tx: TenantTransaction, id: string): Promise<AlertRow | null> {
    const [found] = await tx.select().from(progressAlert).where(eq(progressAlert.id, id));
    return found === undefined ? null : row(found);
  }

  async insert(tx: TenantTransaction, alert: NewAlert): Promise<AlertRow> {
    const [inserted] = await tx.insert(progressAlert).values(alert).returning();
    if (inserted === undefined) throw new Error('An inserted alert returns its row.');
    return row(inserted);
  }

  async update(tx: TenantTransaction, id: string, change: AlertChange): Promise<AlertRow> {
    const [updated] = await tx
      .update(progressAlert)
      .set({ ...change, rowVersion: sql`${progressAlert.rowVersion} + 1` })
      .where(eq(progressAlert.id, id))
      .returning();
    if (updated === undefined) throw new Error('An open alert was changed while locked.');
    return row(updated);
  }

  /** Many open alerts in one statement: their facts move on every day of lateness. */
  async refresh(tx: TenantTransaction, changes: readonly AlertRefresh[]): Promise<void> {
    if (changes.length === 0) return;
    const rows = changes.map((change) => ({
      id: change.id,
      severity: change.severity,
      facts: change.facts,
      responsible_org_id: change.responsibleOrgId,
    }));
    const updated = await tx.execute(sql`
      update ${progressAlert} as alert
         set severity = change.severity, facts = change.facts,
             responsible_org_id = change.responsible_org_id,
             clear_streak = 0, last_clean_on = null, row_version = alert.row_version + 1
        from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
             as change(id uuid, severity text, facts jsonb, responsible_org_id uuid)
       where alert.id = change.id`);
    if (updated.rowCount !== changes.length) {
      throw new Error('An open alert was changed while locked.');
    }
  }

  /** The open alerts that the run of that instant has to tell about. */
  async toldAt(tx: TenantTransaction, projectId: string, at: Date): Promise<AlertRow[]> {
    const rows = await tx
      .select()
      .from(progressAlert)
      .where(
        and(
          eq(progressAlert.projectId, projectId),
          eq(progressAlert.state, 'open'),
          eq(progressAlert.notifiedAt, at),
        ),
      );
    return rows.map(row);
  }

  async findMany(tx: TenantTransaction, ids: readonly string[]): Promise<AlertRow[]> {
    const rows = await tx
      .select()
      .from(progressAlert)
      .where(inArray(progressAlert.id, [...ids]));
    return rows.map(row);
  }

  async seatedPeople(tx: TenantTransaction, projectId: string): Promise<SeatedPerson[]> {
    return tx
      .select({
        userId: projectMembers.userId,
        organisationId: participants.organisationId,
      })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          isNull(projectMembers.deletedAt),
          eq(participants.status, 'active'),
          eq(participants.accessMode, 'user'),
          isNull(participants.deletedAt),
        ),
      );
  }

  /** Whether the company takes part in the project as a subcontractor. */
  async isSubcontractor(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ partyClass: participants.partyClass })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, organisationId),
          eq(participants.partyClass, 'subcontractor'),
          isNull(participants.deletedAt),
        ),
      );
    return rows.length > 0;
  }

  async project(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<{ readonly name: string; readonly code: string | null } | null> {
    const [found] = await tx
      .select({ name: projects.name, code: projects.code })
      .from(projects)
      .where(eq(projects.id, projectId));
    return found ?? null;
  }

  async organisationNames(
    tx: TenantTransaction,
    ids: readonly string[],
  ): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await tx
      .select({ id: organisations.id, name: organisations.legalNameEn })
      .from(organisations)
      .where(sql`${organisations.id} = any(${`{${ids.join(',')}}`}::uuid[])`);
    return new Map(rows.map(({ id, name }) => [id, name]));
  }
}
