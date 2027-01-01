import type { MeetingMinutesResponse } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MeetingRow } from '../meetings/meeting.repository.js';
import { whoCame } from './domain/attendance.js';
import { companiesOf } from './domain/standing.js';
import type { DraftRow } from './minutes.repository.js';
import type { MinutesDependencies } from './minutes.service.js';

/**
 * The draft with what its form offers: the companies taking part now, and the people who attended.
 * Only a writer of the issuing company is given a draft.
 */
export async function draftView(
  { minutes, meetings }: Pick<MinutesDependencies, 'minutes' | 'meetings'>,
  tx: TenantTransaction,
  meeting: MeetingRow,
  draft: DraftRow,
): Promise<NonNullable<MeetingMinutesResponse['draft']>> {
  const active = [...companiesOf(await minutes.places(tx, meeting.projectId)).values()].filter(
    (company) => company.standing === 'active',
  );
  const names = await minutes.companyNames(
    tx,
    active.map((company) => company.organisationId),
  );
  const came = whoCame(await meetings.attendees(tx, meeting.id));
  const people = await minutes.personNames(
    tx,
    came.map((one) => one.userId),
  );
  return {
    rowVersion: draft.rowVersion,
    items: draft.items,
    companies: active
      .map(({ organisationId, hasLogin }) => ({
        organisationId,
        hasLogin,
        name: names.get(organisationId) ?? { nameEn: '', nameAr: null },
      }))
      .sort((a, b) => a.name.nameEn.localeCompare(b.name.nameEn)),
    people: came.map(({ userId, organisationId }) => ({
      userId,
      organisationId,
      name: people.get(userId) ?? '',
    })),
  };
}
