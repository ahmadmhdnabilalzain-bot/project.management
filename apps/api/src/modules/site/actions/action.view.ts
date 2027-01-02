import type { MeetingActionResponse, MeetingActionStatus } from '@pm/contracts';
import type { ActionRow, CompanyNames } from '../minutes/minutes.repository.js';
import { isOverdue } from './domain/action-state.js';

export const companyOf = (names: CompanyNames, id: string) =>
  names.get(id) ?? { nameEn: '', nameAr: null };

export type PersonNames = ReadonlyMap<string, string>;

export const toAction = (
  found: ActionRow,
  names: CompanyNames,
  people: PersonNames,
  today: string,
): MeetingActionResponse => {
  const status = found.status as MeetingActionStatus;
  return {
    id: found.id,
    ref: found.ref,
    meetingId: found.meetingId,
    seriesId: found.seriesId,
    textEn: found.textEn,
    textAr: found.textAr,
    organisationId: found.assigneeOrgId,
    organisationName: companyOf(names, found.assigneeOrgId),
    forOrganisationName: found.forOrgId === null ? null : companyOf(names, found.forOrgId),
    personName: found.assigneeName,
    dueOn: found.dueOn,
    checkOrganisationId: found.checkOrgId,
    checkOrganisationName: companyOf(names, found.checkOrgId),
    checkOn: found.checkOn,
    checker:
      found.checkerUserId === null
        ? null
        : { userId: found.checkerUserId, name: people.get(found.checkerUserId) ?? '' },
    hasCost: found.hasCost,
    status,
    overdue: isOverdue({ status, dueOn: found.dueOn, today }),
    flagged: found.flaggedAt !== null && status !== 'accepted',
    rowVersion: found.rowVersion,
  };
};
