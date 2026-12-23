import type { Permission, Principal } from '@pm/policy';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  dailySiteReports,
  locationNodes,
  participants,
  projectMembers,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { principalFor, type ParticipationRepository } from '../../auth-session/index.js';
import type {
  ActorContext,
  AssigneeResolver,
  ClosedEvent,
  RecordPolicyAttributes,
  RecordRef,
  ReturnedEvent,
  WorkflowModulePort,
} from '../../platform/workflow/ports.js';
import {
  stepOutcomePermissions,
  type AssigneeContext,
  type Candidate,
  type StepDefinition,
} from '../../platform/workflow/index.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { mayOnReport } from './report.access.js';
import { DSR_RECORD_TYPE } from './report.chain.js';
import { ReportNotFoundError } from './report.errors.js';

/** The consultant offices that counter-sign a daily report. */
const COUNTERSIGNERS = ['supervision_consultant', 'lead_consultant'];

interface Current {
  readonly tenantId: string;
  readonly projectId: string;
  readonly ownerOrgId: string;
  readonly createdBy: string | null;
  readonly locationPath: string | null;
}

/**
 * What a daily report gives the approval engine (ADR-0014): its row lock, its attributes, who may
 * take a step, and what a return or the counter-signature does to it.
 */
export class ReportWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly participations: Pick<ParticipationRepository, 'loadParticipation'>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    const rows = await tx
      .select({ id: dailySiteReports.id })
      .from(dailySiteReports)
      .where(eq(dailySiteReports.id, record.id))
      .for('update');
    if (rows.length === 0) throw new ReportNotFoundError();
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** A draft is read only by those who write it; a sent report by everyone on the project. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    const rows = await tx
      .select({ id: dailySiteReports.id })
      .from(dailySiteReports)
      .where(
        and(
          eq(dailySiteReports.id, record.id),
          sql`(${dailySiteReports.submissionNo} > 0 or ${dailySiteReports.ownerOrgId} = ${actor.organisationId})`,
        ),
      );
    if (rows.length === 0) throw new ReportNotFoundError();
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const current = await this.current(tx, record.id);
    return {
      confidential: false,
      ownerOrgId: current.ownerOrgId,
      ...(current.locationPath === null
        ? { resourceType: 'daily_site_report' as const, dimensions: 'none' as const }
        : { locationPath: current.locationPath }),
    };
  }

  /**
   * The contractor's review goes to the reporting company, the counter-signature to the first
   * consultant office that has somebody who could decide it if they signed in now.
   */
  async resolve(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const reportId = context.factsPublic['reportId'];
    if (typeof reportId !== 'string') return [];
    const current = await this.current(tx, reportId);
    const permissions = [...new Set(stepOutcomePermissions(step).values())] as Permission[];
    const organisations =
      step.key === 'countersign' ? await this.offices(tx, current) : [current.ownerOrgId];
    for (const organisationId of organisations) {
      const eligible = await this.eligible(tx, current, organisationId, permissions);
      if (eligible.length > 0) return eligible.map((userId) => ({ userId, organisationId }));
    }
    return [];
  }

  async onReturned(tx: TenantTransaction, event: ReturnedEvent): Promise<void> {
    await tx
      .update(dailySiteReports)
      .set({ status: 'returned', lockDueAt: null, updatedAt: sql`now()` })
      .where(
        and(eq(dailySiteReports.id, event.record.id), eq(dailySiteReports.status, 'submitted')),
      );
  }

  /** Counter-signed. After the lock only the date of the signature is added (design 03 section 3.2). */
  async onClosed(tx: TenantTransaction, event: ClosedEvent): Promise<undefined> {
    if (event.outcome !== 'approved') return;
    const at = this.now();
    const signed = await tx
      .update(dailySiteReports)
      .set({ status: 'countersigned', countersignedAt: at, updatedAt: sql`now()` })
      .where(
        and(eq(dailySiteReports.id, event.record.id), eq(dailySiteReports.status, 'submitted')),
      )
      .returning({ id: dailySiteReports.id });
    if (signed.length > 0) return;
    await tx
      .update(dailySiteReports)
      .set({ countersignedAt: at })
      .where(
        and(
          eq(dailySiteReports.id, event.record.id),
          eq(dailySiteReports.status, 'locked'),
          isNull(dailySiteReports.countersignedAt),
        ),
      );
  }

  private async current(tx: TenantTransaction, reportId: string): Promise<Current> {
    const [row] = await tx
      .select({
        tenantId: dailySiteReports.tenantId,
        projectId: dailySiteReports.projectId,
        ownerOrgId: dailySiteReports.ownerOrgId,
        createdBy: dailySiteReports.createdBy,
        locationPath: locationNodes.path,
      })
      .from(dailySiteReports)
      .leftJoin(locationNodes, eq(locationNodes.id, dailySiteReports.locationId))
      .where(eq(dailySiteReports.id, reportId));
    if (row === undefined) throw new ReportNotFoundError();
    return row;
  }

  private async offices(tx: TenantTransaction, { projectId }: Current): Promise<string[]> {
    const rows = await tx
      .select({ organisationId: participants.organisationId, partyType: participants.partyType })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.status, 'active'),
          eq(participants.accessMode, 'user'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(participants.createdAt, participants.id);
    return COUNTERSIGNERS.flatMap((type) =>
      rows.filter((row) => row.partyType === type).map((row) => row.organisationId),
    );
  }

  /** The users a request of theirs would let decide: a seat becomes a principal as at sign-in. */
  private async eligible(
    tx: TenantTransaction,
    current: Current,
    organisationId: string,
    permissions: readonly Permission[],
  ): Promise<string[]> {
    const { tenantId, projectId, ownerOrgId, createdBy, locationPath } = current;
    const placement = {
      ownerOrgId,
      ...(createdBy === null ? {} : { createdBy }),
      ...(locationPath === null ? {} : { locationPath }),
    };
    const may = (principal: Principal) =>
      permissions.some((permission) => mayOnReport(principal, permission, projectId, placement));
    const seated = await tx
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          eq(participants.organisationId, organisationId),
          isNull(projectMembers.deletedAt),
          isNull(users.deletedAt),
          isNotNull(users.identityId),
        ),
      )
      .orderBy(projectMembers.userId);
    const eligible: string[] = [];
    for (const { userId } of seated) {
      const seat = await this.participations.loadParticipation(tx, tenantId, userId, projectId);
      const principal = seat === null ? null : principalFor(seat)?.principal;
      if (principal && principal.suspended !== true && principal.orgId === organisationId) {
        if (may(principal)) eligible.push(userId);
      }
    }
    return eligible;
  }
}

/** What the engine needs to run a daily report. The API and the worker's timer job both use it. */
export function reportRegistration(workflow: ReportWorkflow): WorkflowRegistration {
  return { recordType: DSR_RECORD_TYPE, module: workflow, resolver: workflow };
}
