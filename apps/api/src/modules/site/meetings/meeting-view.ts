import type { MeetingDetailResponse, MeetingResponse } from '@pm/contracts';
import type { MeetingDetail } from './meeting-reader.js';
import type { MeetingRow } from './meeting.repository.js';

export const toMeeting = (meeting: MeetingRow): MeetingResponse => ({
  id: meeting.id,
  seriesId: meeting.seriesId,
  ref: meeting.ref,
  sequenceNo: meeting.sequenceNo,
  date: meeting.occurrenceDate,
  scheduledAt: meeting.scheduledAt.toISOString(),
  status: meeting.status as MeetingResponse['status'],
  needsMove: meeting.needsMove,
  cancelReason: meeting.cancelReason,
  venueText: meeting.venueText,
  onlineLink: meeting.onlineLink,
  chairOrganisationId: meeting.chairOrgId,
  rowVersion: meeting.rowVersion,
});

export const toDetail = (detail: MeetingDetail): MeetingDetailResponse => ({
  ...toMeeting(detail.meeting),
  titleEn: detail.series.titleEn,
  titleAr: detail.series.titleAr,
  seriesStatus: detail.series.status as MeetingDetailResponse['seriesStatus'],
  seriesRowVersion: detail.series.rowVersion,
  agenda: detail.agenda.map(({ id, seq, titleEn, titleAr, timeMin }) => ({
    id,
    seq,
    titleEn,
    titleAr,
    timeMin,
  })),
  attendees: detail.attendees.map(({ id, organisationId, userId, roleLabel, attendance }) => ({
    id,
    organisationId,
    userId,
    roleLabel,
    attendance: attendance as MeetingDetailResponse['attendees'][number]['attendance'],
  })),
});
