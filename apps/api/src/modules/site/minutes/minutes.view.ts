import type { IssuedMinutesResponse, MinuteItemInput, NoCopyReason } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { companyOf, toAction } from '../actions/action.view.js';
import type { CommentRow } from './comments/comments.repository.js';
import { takesComments } from './comments/comments.service.js';
import { companiesOf, mayTakeCopy } from './domain/standing.js';
import type { MinutesRepository, MinutesRow } from './minutes.repository.js';

/** What the reader's company is to the series these minutes belong to. */
export interface MinutesReader {
  /** The day on site, which decides what is overdue. */
  readonly today: string;
  readonly runsSeries: boolean;
  /** The reader may give a missing copy, once its company is active again. */
  readonly mayGive: boolean;
  /** The approval step the reader may decide now. */
  readonly openStep: IssuedMinutesResponse['openStep'];
  readonly comments: {
    /** The comments the scope of the transaction shows. */
    readonly rows: readonly CommentRow[];
    readonly readerOrgId: string;
    readonly now: Date;
    /** The person's role comments, or answers comments. */
    readonly mayAdd: boolean;
    readonly mayResolve: boolean;
  };
}

/** One issued version as the scope of the transaction shows it, with the names it prints. */
export async function presentMinutes(
  minutes: MinutesRepository,
  tx: TenantTransaction,
  row: MinutesRow,
  { today, runsSeries, mayGive, openStep, comments }: MinutesReader,
): Promise<IssuedMinutesResponse> {
  const items = await minutes.items(tx, row.id);
  const attendees = await minutes.attendees(tx, row.id);
  const actions = new Map(
    (
      await minutes.actions(
        tx,
        items.flatMap((item) => (item.actionId === null ? [] : [item.actionId])),
      )
    ).map((action) => [action.id, action]),
  );
  // Who else was to get a copy, and how it stands, is the chair's business alone.
  const noCopies = runsSeries ? await minutes.noCopies(tx, row.id) : [];
  const standings = companiesOf(await minutes.places(tx, row.projectId));
  const names = await minutes.companyNames(tx, [
    ...noCopies.map((entry) => entry.organisationId),
    ...comments.rows.map((comment) => comment.ownerOrgId),
    ...attendees.map((attendee) => attendee.organisationId),
    ...[...actions.values()].flatMap((a) => [
      a.assigneeOrgId,
      a.checkOrgId,
      ...(a.forOrgId ? [a.forOrgId] : []),
    ]),
  ]);
  return {
    id: row.id,
    meetingId: row.meetingId,
    meetingRef: row.meetingRef,
    heldOn: row.heldOn,
    titleEn: row.titleEn,
    titleAr: row.titleAr,
    versionNo: row.versionNo,
    status: row.status as IssuedMinutesResponse['status'],
    issuedAt: row.issuedAt.toISOString(),
    approval:
      row.approvedAt === null || row.approvedByName === null
        ? null
        : { approvedAt: row.approvedAt.toISOString(), approvedByName: row.approvedByName },
    openStep,
    commentWindowClosesAt: row.commentWindowClosesAt?.toISOString() ?? null,
    canComment:
      comments.mayAdd &&
      comments.readerOrgId !== row.ownerOrgId &&
      standings.get(comments.readerOrgId)?.standing === 'active' &&
      takesComments(row, comments.now),
    canResolve:
      comments.mayResolve &&
      comments.readerOrgId === row.ownerOrgId &&
      standings.get(comments.readerOrgId)?.standing === 'active',
    comments: comments.rows.map((comment) => ({
      id: comment.id,
      itemKey: comment.itemKey,
      organisationName: companyOf(names, comment.ownerOrgId),
      byName: comment.byName,
      text: comment.body,
      language: comment.lang as IssuedMinutesResponse['comments'][number]['language'],
      createdAt: comment.createdAt.toISOString(),
      status: comment.status as IssuedMinutesResponse['comments'][number]['status'],
      resolutionNote: comment.resolutionNote,
    })),
    attendees: attendees.map((attendee) => ({
      organisationId: attendee.organisationId,
      organisationName: companyOf(names, attendee.organisationId),
      personName: attendee.personName,
      attendance: attendee.attendance as IssuedMinutesResponse['attendees'][number]['attendance'],
    })),
    withoutCopy: noCopies.map((entry) => ({
      organisationId: entry.organisationId,
      organisationName: companyOf(names, entry.organisationId),
      reason: entry.reason as NoCopyReason,
      mayGive: mayGive && mayTakeCopy(standings.get(entry.organisationId)),
    })),
    items: items.map((item) => {
      const found = item.actionId === null ? undefined : actions.get(item.actionId);
      return {
        itemKey: item.itemKey,
        seq: item.seq,
        kind: item.kind as MinuteItemInput['kind'],
        textEn: item.textEn,
        textAr: item.textAr,
        decidedByPartyClass: item.decidedByPartyClass as MinuteItemInput['decidedByPartyClass'],
        contractualFlag: item.contractualFlag,
        visibility: item.visibility as MinuteItemInput['visibility'],
        hasCost: item.hasCost,
        action: found === undefined ? null : toAction(found, names, today),
      };
    }),
  };
}
