/**
 * Removing a company from a project, with the hand-over of the records it alone is responsible for
 * (docs/design/party-hand-over.md). The host organisation only. Suspend, hand over and remove run
 * in the caller's one transaction, so there is no half-done state to resume.
 */
import { Inject, Injectable } from '@nestjs/common';
import { PROBLEM_CODES } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import {
  DepartureTakeBacks,
  type LeftBehindKind,
} from '../../../platform/grants/departure-take-back.js';
import { type HeldRecords, RecordGrantService } from '../../../platform/grants/index.js';
import { assertAppointmentCanEnd, ContractError } from '../../contracts/index.js';
import { noticesFor } from '../domain/removal-notices.js';
import type {
  RemovalPreview,
  RemovalRequest,
  RemovalResult,
} from '../participant-removal.contract.js';
import { TENANCY_RULES, TenancyNotFoundError, TenancyRuleError } from '../domain/tenancy.errors.js';
import {
  type Appointment,
  projectAppointments,
  workflowStandingOf,
} from '../repositories/participant-removal.repository.js';
import { ParticipantService } from './participant.service.js';

/** Who is asking, on which project. The transaction is scoped to both. */
export interface RemovalCaller {
  readonly principal: Principal;
  readonly projectId: string;
}

/** Records about a named person: the client side and consultants take them only for their own. */
const NAMED_PEOPLE_TYPES: readonly string[] = ['attendance_event'];
/** The answer is kept for a replay, which has a size limit. The audit log names every record. */
export const MAX_LISTED_TAKEN_BACK = 200;
const OUTSIDE_NAMES: readonly string[] = ['developer', 'consultant'];

interface Subject {
  readonly appointment: Appointment;
  readonly all: readonly Appointment[];
  /** Another appointment keeps the company's grants, so nothing needs a new holder. */
  readonly staysThroughAnother: boolean;
  readonly isHost: boolean;
}

const live = (each: Appointment): boolean =>
  each.accessMode === 'user' && (each.status === 'active' || each.status === 'suspended');

@Injectable()
export class ParticipantRemovalService {
  constructor(
    @Inject(ParticipantService) private readonly participants: ParticipantService,
    @Inject(RecordGrantService) private readonly grants: RecordGrantService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(DepartureTakeBacks) private readonly takeBacks: DepartureTakeBacks,
  ) {}

  async preview(
    tx: TenantTransaction,
    caller: RemovalCaller,
    participantId: string,
  ): Promise<RemovalPreview> {
    const { appointment, all, staysThroughAnother, isHost } = await this.subject(
      tx,
      caller,
      participantId,
    );
    const records =
      staysThroughAnother || isHost
        ? []
        : await this.grants.heldAlone(tx, appointment.organisationId);
    const blockers: RemovalPreview['blockers'] = [];
    if (isHost) blockers.push('HOST');
    if (await this.holdsContractRole(tx, caller, participantId)) blockers.push('CONTRACT_ROLE');
    const leaves = !staysThroughAnother && !isHost && live(appointment);
    const takeBack = leaves ? await this.takeBacks.list(tx, bindingOf(appointment)) : [];
    const stays = staysThroughAnother || isHost;
    const { openSteps: open, namedLater } = stays
      ? { openSteps: 0, namedLater: 0 }
      : await workflowStandingOf(tx, appointment.organisationId);
    // A record that is taken back holds one open step, the company's own: not a blocker.
    // The two are read one after the other, so a step decided in between must not give a minus.
    const openSteps = Math.max(0, open - takeBack.length);
    const leftBehind = async (kind: LeftBehindKind): Promise<number> =>
      stays ? 0 : this.takeBacks.leftBehind(kind, tx, bindingOf(appointment), caller.projectId);
    // In turn: each count rebinds the party of the one transaction.
    const openBlockers = await leftBehind('openBlockers');
    const rfisAwaitingAnswer = await leftBehind('rfisAwaitingAnswer');
    const openInspections = await leftBehind('openInspections');
    if (openSteps > 0) blockers.push('OPEN_STEPS');
    return {
      participantId,
      organisationId: appointment.organisationId,
      records,
      receivers: await this.withClaimsThatStay(
        tx,
        appointment.organisationId,
        records,
        receiversOf(
          all,
          appointment.organisationId,
          records,
          leaves ? await this.takeBacks.reviewersOf(tx, bindingOf(appointment)) : new Set(),
        ),
      ),
      notices: noticesFor(
        records.map((held) => held.recordType),
        { namedLater, openBlockers, rfisAwaitingAnswer, openInspections },
      ),
      takeBack,
      openSteps,
      blockers,
    };
  }

  /** One after the other: each is a statement of the one transaction. */
  private async withClaimsThatStay(
    tx: TenantTransaction,
    leaving: string,
    records: readonly HeldRecords[],
    receivers: ReturnType<typeof receiversOf>,
  ): Promise<RemovalPreview['receivers']> {
    const claims = records.some((held) => held.recordType === 'payment_claim');
    const result: RemovalPreview['receivers'] = [];
    for (const receiver of receivers) {
      const claimsThatStay = claims
        ? await this.grants.claimsStaying(tx, leaving, receiver.organisationId)
        : 0;
      result.push({ ...receiver, claimsThatStay });
    }
    return result;
  }

  async remove(
    tx: TenantTransaction,
    caller: RemovalCaller,
    participantId: string,
    request: RemovalRequest,
  ): Promise<RemovalResult> {
    const { principal, projectId } = caller;
    const { appointment, staysThroughAnother, isHost } = await this.subject(
      tx,
      caller,
      participantId,
    );
    if (isHost) {
      throw new TenancyRuleError(
        TENANCY_RULES.illegalTransition,
        'The host organisation of the project cannot be removed.',
      );
    }
    const context = { tenantId: principal.tenantId, actorUserId: principal.userId };
    const move = (action: 'suspend' | 'remove') =>
      this.participants.transitionIn(tx, context, participantId, action);
    // The contract lock before the grant lock of the hand-over: the order of every removal.
    await assertAppointmentCanEnd(tx, {
      projectId,
      participantId,
      actorUserId: principal.userId,
    });
    // An invited company holds nothing alone, and a record-only one holds no grant.
    const leaves = !staysThroughAnother && appointment.status !== 'invited' && live(appointment);
    const leaving = bindingOf(appointment);
    const takeBack =
      leaves && request.handOverTo !== undefined ? await this.takeBacks.list(tx, leaving) : [];
    // Record locks, then the project's grant lock, then the first audit entry: the order of a
    // decision and of every grant.
    await this.takeBacks.lock(tx, leaving, takeBack);
    await this.grants.lockProject(tx);
    // Read again under the lock: another removal of the same company may have ended meanwhile.
    const now = await this.subject(tx, caller, participantId);
    if (now.staysThroughAnother !== staysThroughAnother) {
      throw new TenancyRuleError(
        TENANCY_RULES.illegalTransition,
        'The appointments of this company changed while it was being removed. Try again.',
      );
    }
    // Under the project's grant lock, which a step that opens for another company also takes.
    if (leaves && request.handOverTo !== undefined) {
      const reviewing = await this.takeBacks.reviewersOf(tx, leaving);
      if (reviewing.has(request.handOverTo)) {
        throw new TenancyRuleError(
          TENANCY_RULES.openSteps,
          'This company is reviewing submittals it would receive, and no company approves what it owns. Have those reviews decided first, or choose another company.',
        );
      }
    }
    // While the company is still as the host found it, before it is suspended for the hand-over.
    const takenBack = await this.takeBacks.takeBack(tx, leaving, takeBack, {
      projectId,
      actorUserId: principal.userId,
    });
    let handedOver: HeldRecords[] = [];
    if (leaves) {
      if (request.handOverTo === undefined) {
        const held = await this.grants.heldAlone(tx, appointment.organisationId);
        if (held.length > 0) throw recordsStillHeld(held);
      } else {
        if (appointment.status === 'active') await move('suspend');
        handedOver = await this.grants.handOver(tx, principal, {
          participantId,
          fromOrgId: appointment.organisationId,
          toOrgId: request.handOverTo,
          reason: request.reason,
        });
      }
    }
    await move('remove');
    // Counted after the removal, which holds the project's grant lock: a step opened for the
    // company meanwhile is committed by now, and the refusal undoes everything above.
    const openSteps = staysThroughAnother
      ? 0
      : (await workflowStandingOf(tx, appointment.organisationId)).openSteps;
    if (openSteps > 0) {
      throw new TenancyRuleError(
        TENANCY_RULES.openSteps,
        'This company still has approval steps open. It can be removed once they are decided, or the company that submitted the record withdraws it.',
      );
    }
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'participant.remove',
      recordType: 'participant',
      recordId: participantId,
      before: { orgId: appointment.organisationId, status: appointment.status },
      after: { status: 'removed', reason: request.reason },
    });
    return {
      participantId,
      status: 'removed',
      handedOver,
      takenBack: takenBack.slice(0, MAX_LISTED_TAKEN_BACK),
      takenBackCount: takenBack.length,
    };
  }

  /** The appointment to be ended, for the host only. `404` for one of another project. */
  private async subject(
    tx: TenantTransaction,
    { principal, projectId }: RemovalCaller,
    participantId: string,
  ): Promise<Subject> {
    const rows = await projectAppointments(tx, projectId);
    const all = rows.filter((each) => each.status !== 'removed');
    const hosts = all.some(
      (each) =>
        each.organisationId === principal.orgId &&
        each.isHost &&
        each.status === 'active' &&
        each.accessMode === 'user',
    );
    if (!hosts) {
      throw new DomainError(
        PROBLEM_CODES.forbidden,
        403,
        'Only the host organisation of the project removes a company with its records.',
      );
    }
    const appointment = all.find((each) => each.id === participantId);
    if (appointment === undefined) {
      if (!rows.some((each) => each.id === participantId)) {
        throw new TenancyNotFoundError('Participant');
      }
      throw new TenancyRuleError(
        TENANCY_RULES.illegalTransition,
        'This participant has already been removed.',
      );
    }
    const ofCompany = all.filter((each) => each.organisationId === appointment.organisationId);
    return {
      appointment,
      all,
      staysThroughAnother: ofCompany.some((each) => each.id !== participantId && live(each)),
      isHost: ofCompany.some((each) => each.isHost),
    };
  }

  private async holdsContractRole(
    tx: TenantTransaction,
    { principal, projectId }: RemovalCaller,
    participantId: string,
  ): Promise<boolean> {
    try {
      await assertAppointmentCanEnd(tx, {
        projectId,
        participantId,
        actorUserId: principal.userId,
      });
      return false;
    } catch (error) {
      if (error instanceof ContractError) return true;
      throw error;
    }
  }
}

const bindingOf = ({ organisationId, id }: Appointment) => ({
  partyOrgId: organisationId,
  participantId: id,
});

/** The host or an active main contractor with a login, other than the leaving company (rule 4). */
function receiversOf(
  all: readonly Appointment[],
  leaving: string,
  records: readonly HeldRecords[],
  reviewing: ReadonlySet<string>,
): Omit<RemovalPreview['receivers'][number], 'claimsThatStay'>[] {
  const named = records.some((held) => NAMED_PEOPLE_TYPES.includes(held.recordType));
  const eligible = all.filter(
    (each) =>
      each.organisationId !== leaving &&
      each.status === 'active' &&
      each.accessMode === 'user' &&
      (each.isHost || each.partyType === 'main_contractor'),
  );
  const byCompany = new Map(eligible.map((each) => [each.organisationId, each]));
  return [...byCompany.values()].map(({ organisationId, nameEn, nameAr }) => {
    const outside = all.some(
      (each) => each.organisationId === organisationId && OUTSIDE_NAMES.includes(each.partyClass),
    );
    return {
      organisationId,
      nameEn,
      nameAr,
      blockedBy:
        named && outside
          ? ('NAMED_PEOPLE' as const)
          : reviewing.has(organisationId)
            ? ('REVIEWING' as const)
            : null,
    };
  });
}

/** The refusal that names what still blocks: record types and counts, never a record. */
function recordsStillHeld(held: readonly HeldRecords[]): TenancyRuleError {
  const what = held.map(({ recordType, records }) => `${records} ${recordType}`).join(', ');
  return new TenancyRuleError(
    TENANCY_RULES.recordsToHandOver,
    `This company alone is responsible for records of this project (${what}). Name the company that receives them in handOverTo.`,
  );
}
