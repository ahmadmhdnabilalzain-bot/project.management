import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import { ProjectNotFoundError } from '../site.errors.js';
import type {
  AgendaItemRow,
  AttendeeRow,
  MeetingRepository,
  MeetingRow,
  SeriesRow,
} from './meeting.repository.js';

export interface MeetingDetail {
  readonly meeting: MeetingRow;
  readonly series: Pick<SeriesRow, 'titleEn' | 'titleAr' | 'durationMin' | 'status' | 'rowVersion'>;
  readonly agenda: readonly AgendaItemRow[];
  readonly attendees: readonly AttendeeRow[];
}

export const invalid = (path: string, message: string): RequestValidationError =>
  new RequestValidationError([{ path, message }]);

export async function assertProject(
  settings: Pick<SiteSettingsRepository, 'projectExists'>,
  tx: TenantTransaction,
  projectId: string,
): Promise<void> {
  if (!(await settings.projectExists(tx, projectId))) throw new ProjectNotFoundError();
}

export async function seriesOf(
  meetings: MeetingRepository,
  tx: TenantTransaction,
  seriesId: string,
): Promise<SeriesRow> {
  const series = await meetings.series(tx, seriesId);
  if (series === undefined) throw new Error('A meeting is readable and its series is not.');
  return series;
}

/** One meeting as the caller's scope sees it, or the answer of a meeting that does not exist. */
export async function meetingDetail(
  meetings: MeetingRepository,
  tx: TenantTransaction,
  projectId: string,
  meetingId: string,
): Promise<MeetingDetail> {
  const meeting = await meetings.meeting(tx, projectId, meetingId);
  if (meeting === undefined) throw new ProjectNotFoundError();
  return {
    meeting,
    series: await seriesOf(meetings, tx, meeting.seriesId),
    agenda: await meetings.agenda(tx, meeting.id),
    attendees: await meetings.attendees(tx, meeting.id),
  };
}
