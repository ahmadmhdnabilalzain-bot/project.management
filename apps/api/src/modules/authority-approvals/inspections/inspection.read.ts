/** The views of visits and actions. What a screen may offer is decided here, per caller. */
import type {
  AuthorityAction,
  AuthorityVisit,
  AuthorityVisitDetail,
  ListAuthorityVisitsQuery,
} from '@pm/contracts';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { Caller } from '../register/authority.access.js';
import { requirementNotFound } from '../register/authority.errors.js';
import { reinspectionSources } from './report-state.js';
import { mayConfirm, mayMarkDone, takeOverChoices, visitMay } from './inspection.access.js';
import type {
  ActionRow,
  AttendeeRow,
  AuthorityVisitRepository,
  VisitRow,
} from './inspection.repository.js';

export class AuthorityVisitReads {
  constructor(
    private readonly visits: AuthorityVisitRepository,
    private readonly clock: Clock,
  ) {}

  /** One page, newest first, and the number to read on from when there is more. */
  async list(
    tx: TenantTransaction,
    caller: Caller,
    filter: ListAuthorityVisitsQuery,
    after?: number,
  ): Promise<{ items: AuthorityVisit[]; next: number | null }> {
    const { projectId } = caller;
    const found = await this.visits.list(tx, projectId, filter, after);
    const rows = found.slice(0, filter.limit);
    const actions = await this.visits.actionsOf(
      tx,
      projectId,
      rows.map((row) => row.id),
    );
    // Whole chains, so that "the latest attempt" is right whatever the filter and the page show.
    const sources = await reinspectionSources(
      tx,
      await this.visits.chains(
        tx,
        projectId,
        rows.map((row) => row.chainRootId),
      ),
    );
    const last = rows.at(-1);
    return {
      items: rows.map((row) => toVisit(caller, row, actions, sources)),
      next: found.length > rows.length && last !== undefined ? last.seq : null,
    };
  }

  async detail(tx: TenantTransaction, caller: Caller, id: string): Promise<AuthorityVisitDetail> {
    const { projectId } = caller;
    const row = await this.visits.find(tx, projectId, id);
    if (row === null) throw requirementNotFound();
    const actions = await this.visits.actionsOf(tx, projectId, [id]);
    const sources = await reinspectionSources(
      tx,
      await this.visits.chain(tx, projectId, row.chainRootId),
    );
    const today = dubaiDateOf(this.clock.now());
    const situation = await this.visits.situationOf(tx, projectId, row.hostOrgId);
    return {
      ...toVisit(caller, row, actions, sources),
      takeOverOrgIds: [...takeOverChoices(caller, situation)],
      attendees: (await this.visits.attendeesOf(tx, projectId, id)).map(toAttendee),
      actions: actions.map((action) => toAction(caller, action, row, today)),
    };
  }

  async action(tx: TenantTransaction, caller: Caller, id: string): Promise<AuthorityAction> {
    const action = await this.visits.findAction(tx, caller.projectId, id);
    if (action === null) throw requirementNotFound();
    const visit = await this.visits.find(tx, caller.projectId, action.inspectionId);
    if (visit === null) throw requirementNotFound();
    return toAction(caller, action, visit, dubaiDateOf(this.clock.now()));
  }
}

const isoOrNull = (value: Date | null): string | null => value?.toISOString() ?? null;

function toVisit(
  caller: Caller,
  row: VisitRow,
  actions: readonly ActionRow[],
  sources: ReadonlySet<string>,
): AuthorityVisit {
  return {
    id: row.id,
    ref: row.ref,
    authorityKey: row.authorityKey,
    authorityKind: row.authorityKind as AuthorityVisit['authorityKind'],
    inspectionType: row.inspectionType,
    inspectionTypeNote: row.inspectionTypeNote,
    initiator: row.initiator as AuthorityVisit['initiator'],
    status: row.status as AuthorityVisit['status'],
    result: row.result as AuthorityVisit['result'],
    resultReason: row.resultReason,
    resultRecordedAt: isoOrNull(row.resultRecordedAt),
    authorityReference: row.authorityReference,
    reportAttachmentId: row.reportAttachmentId,
    scheduledStart: isoOrNull(row.scheduledStart),
    scheduledEnd: isoOrNull(row.scheduledEnd),
    windowStart: row.windowStart,
    windowEnd: row.windowEnd,
    // A held visit waits for its result, and the result for the report.
    reportOverdue: row.status === 'held',
    hostOrgId: row.hostOrgId,
    locationNodeId: row.locationNodeId,
    requirementId: row.requirementId,
    originalInspectionId: row.originalInspectionId,
    chainRootId: row.chainRootId,
    attemptNo: row.attemptNo,
    cancelReason: row.cancelReason,
    openActionCount: actions.filter((a) => a.inspectionId === row.id && a.status !== 'closed')
      .length,
    rowVersion: row.rowVersion,
    may: visitMay(caller, row, sources.has(row.id)),
  };
}

const toAttendee = (row: AttendeeRow): AuthorityVisitDetail['attendees'][number] => ({
  id: row.id,
  side: row.side as AuthorityVisitDetail['attendees'][number]['side'],
  orgId: row.orgId,
  userId: row.userId,
  roleLabel: row.roleLabel,
  attended: row.attended,
});

function toAction(caller: Caller, row: ActionRow, visit: VisitRow, today: string): AuthorityAction {
  const confirms = row.status === 'done' && mayConfirm(caller, row);
  return {
    id: row.id,
    inspectionId: row.inspectionId,
    text: row.text,
    language: row.language as AuthorityAction['language'],
    severity: row.severity as AuthorityAction['severity'],
    assignedOrgId: row.assignedOrgId,
    assignedUserId: row.assignedUserId,
    dueOn: row.dueOn,
    status: row.status as AuthorityAction['status'],
    // ISO days compare as text. The due day itself is still in time.
    overdue: row.status === 'open' && row.dueOn < today,
    doneAt: isoOrNull(row.doneAt),
    closedAt: isoOrNull(row.closedAt),
    rowVersion: row.rowVersion,
    may: {
      done: row.status === 'open' && mayMarkDone(caller, row, visit),
      close: confirms,
      reopen: confirms,
    },
  };
}
