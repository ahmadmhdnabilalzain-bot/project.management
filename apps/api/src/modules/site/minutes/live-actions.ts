/**
 * The action a line of the minutes becomes: numbered and written when the line takes effect,
 * changed or cancelled when the issued minutes say something else (design decision D-4).
 */
import { randomUUID } from 'node:crypto';
import { meetingActionCancelledV1, meetingActionChangedV1 } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { MinutesIncompleteError } from '../site.errors.js';
import type { MeetingRow, SeriesRow } from '../meetings/meeting.repository.js';
import type { CheckedAction, CheckedItem } from './domain/issue-rules.js';
import { changesOf, type FieldValue } from './domain/live-actions.js';
import type { ActionRow } from './minutes.repository.js';
import type { MinutesDependencies } from './minutes.service.js';

const actionPrefix = (series: SeriesRow): string => `A${series.numberingPrefix.slice(1)}`;

function actionRef(formatted: string, series: SeriesRow, chairCode: string): string {
  const cut = formatted.lastIndexOf('-');
  const project = formatted.slice(actionPrefix(series).length + 1, cut);
  return `ACT-${project}-${chairCode}-${series.code}${formatted.slice(cut)}`;
}

export type AskedItem = CheckedItem & { readonly action: CheckedAction };

export interface Writing {
  readonly principal: Principal;
  readonly meeting: Pick<MeetingRow, 'id' | 'tenantId' | 'projectId' | 'heldAt'>;
  readonly series: SeriesRow;
}

const accepted = (live: ActionRow) =>
  new MinutesIncompleteError(
    `${live.ref} is already accepted. Keep its line as it is, and add a new line for what is asked now.`,
  );

const plain = (value: string | null): FieldValue => ({ value, shown: value });

export class LiveActions {
  constructor(private readonly deps: MinutesDependencies) {}

  /** The numbering lock: take it before anything that audits. */
  async numbers(tx: TenantTransaction, { principal, meeting, series }: Writing, count: number) {
    if (count === 0) return [];
    const { projectId } = meeting;
    const chairCode = await this.deps.shortCodes.issue(tx, {
      projectId,
      organisationId: principal.orgId,
    });
    const numbers: string[] = [];
    for (let at = 0; at < count; at += 1) {
      const number = await this.deps.numbering.allocateNumber(tx, {
        projectId,
        series: actionPrefix(series),
      });
      numbers.push(actionRef(number.formatted, series, chairCode));
    }
    return numbers;
  }

  /** The row alone: the caller gives it to its companies in the same transaction. */
  async insert(tx: TenantTransaction, writing: Writing, item: AskedItem, ref: string) {
    const { principal, meeting, series } = writing;
    const { assignee, forCompany, personId, dueOn, checker, checkerUserId, checkOn } = item.action;
    const names = await this.names(tx, [personId]);
    const id = randomUUID();
    await this.deps.minutes.insertAction(tx, {
      id,
      tenantId: meeting.tenantId,
      projectId: meeting.projectId,
      ownerOrgId: principal.orgId,
      ref,
      seriesId: series.id,
      meetingId: meeting.id,
      itemKey: item.itemKey,
      textEn: item.textEn,
      textAr: item.textAr,
      assigneeOrgId: assignee,
      forOrgId: forCompany,
      assigneeUserId: personId,
      assigneeName: names(personId),
      dueOn,
      checkOrgId: checker,
      checkerUserId,
      checkOn,
      hasCost: item.hasCost,
      createdBy: principal.userId,
    });
    return id;
  }

  /** The minutes' wording wins. Says nothing and writes nothing when they agree. */
  async confirm(tx: TenantTransaction, writing: Writing, live: ActionRow, item: AskedItem) {
    const { personId, dueOn, isCheckerNamed } = item.action;
    // Whoever issues does not become the checker: the checking company is the same, or the line
    // would be another action (`reconcile`).
    const checkerUserId = isCheckerNamed ? item.action.checkerUserId : live.checkerUserId;
    // A day that a check moved stays while the line still says what it said before. A day changed
    // in the minutes wins, and so does a due date that has passed the moved day.
    const isAsSaid = item.action.checkOn === (live.lineCheckOn ?? live.checkOn);
    const checkOn = isAsSaid && live.checkOn >= dueOn ? live.checkOn : item.action.checkOn;
    const names = await this.names(tx, [live.checkerUserId, personId, checkerUserId]);
    const person = (id: string | null, name = names(id)): FieldValue => ({
      value: id,
      shown: name,
    });
    const changes = changesOf(
      {
        textEn: plain(live.textEn),
        textAr: plain(live.textAr),
        dueOn: plain(live.dueOn),
        checkOn: plain(live.checkOn),
        person: person(live.assigneeUserId, live.assigneeName),
        checker: person(live.checkerUserId),
      },
      {
        textEn: plain(item.textEn),
        textAr: plain(item.textAr),
        dueOn: plain(dueOn),
        checkOn: plain(checkOn),
        person: person(personId),
        checker: person(checkerUserId),
      },
    );
    if (changes.length === 0 && live.hasCost === item.hasCost) return;
    if (live.status === 'accepted') throw accepted(live);
    // What was reported done answered the old words.
    const isReopened =
      live.status === 'reported_done' &&
      changes.some(({ field }) => field === 'textEn' || field === 'textAr');
    await this.deps.actions.update(tx, live.id, {
      ...(isReopened ? { status: 'open' } : {}),
      textEn: item.textEn,
      textAr: item.textAr,
      dueOn,
      checkOn,
      assigneeUserId: personId,
      assigneeName: names(personId),
      checkerUserId,
      hasCost: item.hasCost,
    });
    if (changes.length === 0) return;
    await this.step(tx, writing.principal, live, 'changed', changes);
  }

  /**
   * Accepted work stays done: a line that leaves the minutes does not undo it. A line that stays
   * and asks it of another company would make the accepted action say what it never said.
   */
  async cancel(
    tx: TenantTransaction,
    { principal }: Writing,
    live: ActionRow,
    { isStillAsked }: { readonly isStillAsked: boolean },
  ) {
    if (live.status === 'accepted') {
      if (isStillAsked) throw accepted(live);
      return;
    }
    await this.deps.actions.update(tx, live.id, { status: 'cancelled', flaggedAt: null });
    await this.step(tx, principal, live, 'cancelled', null);
  }

  private async step(
    tx: TenantTransaction,
    principal: Principal,
    live: ActionRow,
    kind: 'changed' | 'cancelled',
    changes: ReturnType<typeof changesOf> | null,
  ) {
    await this.deps.actions.addEvent(tx, {
      id: randomUUID(),
      tenantId: live.tenantId,
      projectId: live.projectId,
      ownerOrgId: live.ownerOrgId,
      actionId: live.id,
      kind,
      note: null,
      changes,
      byOrgId: principal.orgId,
      byUserId: principal.userId,
    });
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: `meeting_action.${kind}`,
      recordType: 'meeting_action',
      recordId: live.id,
      after: { changes },
    });
    const notice = kind === 'changed' ? meetingActionChangedV1 : meetingActionCancelledV1;
    await this.deps.outbox.emit(tx, notice, {
      aggregateId: live.id,
      aggregateVersion: live.rowVersion + 1,
      projectId: live.projectId,
      actor: { type: 'user', id: principal.userId },
      payload: { action_id: live.id, acting_org_id: principal.orgId },
    });
  }

  private async names(tx: TenantTransaction, ids: readonly (string | null)[]) {
    const found = await this.deps.minutes.personNames(
      tx,
      ids.flatMap((id) => (id === null ? [] : [id])),
    );
    return (id: string | null): string | null => (id === null ? null : (found.get(id) ?? null));
  }
}
