/** What a line of the minutes is checked against, read at the moment it takes effect. */
import { type Permission, type Principal, ROLE_GRANTS, ROLE_IDS } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { actingMainContractor } from '../../../platform/parties/acting-main-contractor.js';
import type { MeetingRow } from '../meetings/meeting.repository.js';
import type { IssueFacts } from './domain/issue-rules.js';
import { companiesOf } from './domain/standing.js';
import type { MinutesDependencies } from './minutes.service.js';

const rolesHolding = (permission: Permission): string[] =>
  ROLE_IDS.filter((role) => ROLE_GRANTS[role].permissions.includes(permission));

export async function issueFacts(
  deps: MinutesDependencies,
  tx: TenantTransaction,
  principal: Principal,
  meeting: Pick<MeetingRow, 'id' | 'projectId'>,
  heldOn: string,
) {
  const { projectId } = meeting;
  const issuer = principal.orgId;
  const companies = companiesOf(await deps.minutes.places(tx, projectId));
  const attendees = await deps.meetings.attendees(tx, meeting.id);
  const came = attendees.filter(
    ({ attendance }) => attendance !== null && !attendance.startsWith('absent'),
  );
  const facts: IssueFacts = {
    heldOn,
    issuer,
    companies,
    carrier: await actingMainContractor(tx, projectId, issuer),
    names: await deps.minutes.companyNames(tx, [...companies.keys()]),
    canAct: await deps.minutes.companiesWithRole(
      tx,
      projectId,
      rolesHolding('meeting_action:edit'),
    ),
    canCheck: await deps.minutes.companiesWithRole(
      tx,
      projectId,
      rolesHolding('meeting_action:close'),
    ),
    issuerUserId: principal.userId,
    checkers: await deps.minutes.seatsWithRole(tx, projectId, rolesHolding('meeting_action:close')),
    attended: new Set(
      came.flatMap(({ organisationId, userId }) =>
        userId === null ? [] : [`${organisationId} ${userId}`],
      ),
    ),
  };
  return { facts, attendees };
}
