/** What a notice about issued minutes shows. No minute item is ever part of it. */
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { DescribeRecords } from '../../platform/notifications/ports.js';
import { describeWith, type PresentMeetingRecord } from '../meetings/meeting.describe.js';
import { MinutesRepository } from './minutes.repository.js';

const repository = new MinutesRepository();

const LABEL = { en: 'Minutes', ar: 'محضر الاجتماع' } as const;

const presentMinutes: PresentMeetingRecord = async (tx, projectId, id, locale) => {
  const row = await repository.find(tx, id);
  if (row?.projectId !== projectId) return undefined;
  const [first, second] = locale === 'ar' ? [row.titleAr, row.titleEn] : [row.titleEn, row.titleAr];
  return {
    typeLabel: LABEL[locale],
    reference: row.meetingRef,
    title: first ?? second ?? row.meetingRef,
    status: row.status,
    dueDate: null,
    deepLink: `/projects/${projectId}/meetings/${row.meetingId}/minutes`,
  };
};

export const describeMinutes = (
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords => describeWith(database, logger, presentMinutes);
