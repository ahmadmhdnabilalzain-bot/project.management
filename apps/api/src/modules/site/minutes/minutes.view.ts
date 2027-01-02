import type { IssuedMinutesResponse, MinuteItemInput, NoCopyReason } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { issuedCompanies, mayBeGivenCopy } from './domain/audience.js';
import { companiesOf } from './domain/standing.js';
import type { ActionRow, MinutesRepository, MinutesRow } from './minutes.repository.js';

/** What the reader's company is to the series these minutes belong to. */
export interface MinutesReader {
  readonly runsSeries: boolean;
  /** The reader may give a missing copy, once its company is active again. */
  readonly mayGive: boolean;
}

/** One issued version as the scope of the transaction shows it, with the names it prints. */
export async function presentMinutes(
  minutes: MinutesRepository,
  tx: TenantTransaction,
  row: MinutesRow,
  { runsSeries, mayGive }: MinutesReader,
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
  const issued = issuedCompanies(attendees, { items, actions: [...actions.values()] });
  const names = await minutes.companyNames(tx, [
    ...noCopies.map((entry) => entry.organisationId),
    ...attendees.map((attendee) => attendee.organisationId),
    ...[...actions.values()].flatMap((a) => [
      a.assigneeOrgId,
      a.checkOrgId,
      ...(a.forOrgId ? [a.forOrgId] : []),
    ]),
  ]);
  const company = (id: string) => names.get(id) ?? { nameEn: '', nameAr: null };
  const action = (found: ActionRow) => ({
    id: found.id,
    ref: found.ref,
    meetingId: found.meetingId,
    textEn: found.textEn,
    textAr: found.textAr,
    organisationId: found.assigneeOrgId,
    organisationName: company(found.assigneeOrgId),
    forOrganisationName: found.forOrgId === null ? null : company(found.forOrgId),
    personName: found.assigneeName,
    dueOn: found.dueOn,
    checkOrganisationId: found.checkOrgId,
    checkOrganisationName: company(found.checkOrgId),
    checkOn: found.checkOn,
    hasCost: found.hasCost,
    status: found.status as 'open',
  });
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
      organisationName: company(attendee.organisationId),
      personName: attendee.personName,
      attendance: attendee.attendance as IssuedMinutesResponse['attendees'][number]['attendance'],
    })),
    withoutCopy: noCopies.map((entry) => ({
      organisationId: entry.organisationId,
      organisationName: company(entry.organisationId),
      reason: entry.reason as NoCopyReason,
      mayGive: mayGive && mayBeGivenCopy(standings.get(entry.organisationId), issued),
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
        action: found === undefined ? null : action(found),
      };
    }),
  };
}
