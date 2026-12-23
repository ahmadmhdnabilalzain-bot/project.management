import type { IssuedMinutesResponse, MinuteItemInput } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { companyOf, toAction } from '../actions/action.view.js';
import type { MinutesRepository, MinutesRow } from './minutes.repository.js';

/** One issued version as the scope of the transaction shows it, with the names it prints. */
export async function presentMinutes(
  minutes: MinutesRepository,
  tx: TenantTransaction,
  row: MinutesRow,
  today: string,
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
  const names = await minutes.companyNames(tx, [
    ...attendees.map((attendee) => attendee.organisationId),
    ...[...actions.values()].flatMap((a) => [a.assigneeOrgId, a.checkOrgId]),
  ]);
  return {
    id: row.id,
    meetingId: row.meetingId,
    meetingRef: row.meetingRef,
    heldOn: row.heldOn,
    titleEn: row.titleEn,
    titleAr: row.titleAr,
    versionNo: row.versionNo,
    status: 'issued_for_comment',
    issuedAt: row.issuedAt.toISOString(),
    attendees: attendees.map((attendee) => ({
      organisationId: attendee.organisationId,
      organisationName: companyOf(names, attendee.organisationId),
      personName: attendee.personName,
      attendance: attendee.attendance as IssuedMinutesResponse['attendees'][number]['attendance'],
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
