/**
 * The issued minutes of one meeting as a file (design 03 §4.3): read as the person who asked, so
 * it holds the items their company was given and nothing else (ADR-0017 D7).
 */
import { type ExportLocale, PROBLEM_CODES, type IssuedMinutesResponse } from '@pm/contracts';
import { type MeetingMinutesData, meetingMinutesV1 } from '@pm/doc-templates';
import { z } from 'zod';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { Database } from '../../../platform/database/database.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { Clock } from '../../../platform/events/clock.js';
import type {
  ExportDataset,
  ExportFilters,
  ExportHeading,
  ExportSeat,
  ExportTable,
} from '../../exports/index.js';
import { siteDate } from '../weather/weather-days.js';
import { SiteSettingsRepository } from '../site-settings.repository.js';
import { assertProject } from '../meetings/meeting-reader.js';
import { assertTakesPart } from '../site-access.js';
import { ProjectNotFoundError } from '../site.errors.js';
import { mayViewMinutes } from './minutes.access.js';
import { MinutesRepository } from './minutes.repository.js';
import { presentMinutes } from './minutes.view.js';

const filtersSchema = z.strictObject({ minutesId: z.uuid() });

const TEXTS = {
  en: { title: 'Minutes', number: 'Number', text: 'What was said or asked' },
  ar: { title: 'محضر الاجتماع', number: 'الرقم', text: 'ما قيل أو طُلب' },
} as const;

function filtersOf(filters: ExportFilters) {
  const parsed = filtersSchema.safeParse(filters);
  if (!parsed.success) {
    throw new DomainError(
      PROBLEM_CODES.validationFailed,
      422,
      'These are not filters of this list.',
    );
  }
  return parsed.data;
}

/** The read route's right. */
function authorise({ principal, projectId }: ExportSeat): Promise<void> {
  if (mayViewMinutes(principal, projectId)) return Promise.resolve();
  return Promise.reject(
    new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.'),
  );
}

/** The spreadsheet: one row for each item. */
function tableOf(minutes: IssuedMinutesResponse, locale: ExportLocale): ExportTable {
  const text = TEXTS[locale];
  return {
    title: `${text.title} ${minutes.meetingRef}`,
    columns: [
      { header: text.number, kind: 'integer' },
      { header: text.text, kind: 'text' },
    ],
    rows: minutes.items.map((item) => [
      item.seq,
      (locale === 'ar' ? (item.textAr ?? item.textEn) : (item.textEn ?? item.textAr)) ?? null,
    ]),
  };
}

const named = (name: { readonly nameEn: string; readonly nameAr: string | null }) => ({
  en: name.nameEn,
  ar: name.nameAr,
});

function pageData(
  minutes: IssuedMinutesResponse,
  timeZone: string,
  { projectName, companyName }: ExportHeading,
): MeetingMinutesData {
  const { approval } = minutes;
  return {
    reference: minutes.meetingRef,
    title: { en: minutes.titleEn, ar: minutes.titleAr },
    projectName,
    companyName,
    heldOn: minutes.heldOn,
    issuedOn: siteDate(new Date(minutes.issuedAt), timeZone),
    approval: approval && {
      name: approval.approvedByName,
      on: siteDate(new Date(approval.approvedAt), timeZone),
    },
    items: minutes.items.map((item) => ({
      seq: item.seq,
      kind: item.kind,
      decidedBy: item.decidedByPartyClass,
      contractual: item.contractualFlag,
      textEn: item.textEn,
      textAr: item.textAr,
      action: item.action && {
        reference: item.action.ref,
        company: named(item.action.organisationName),
        person: item.action.personName,
        dueOn: item.action.dueOn,
      },
    })),
    attendees: minutes.attendees.map((attendee) => ({
      company: named(attendee.organisationName),
      person: attendee.personName,
      attendance: attendee.attendance,
    })),
  };
}

export function meetingMinutesExport(deps: {
  readonly database: Pick<Database, 'withScope'>;
  readonly clock: Clock;
}): ExportDataset {
  const minutes = new MinutesRepository();
  const settings = new SiteSettingsRepository();
  return {
    id: 'meeting-minutes',
    module: 'site',
    checkFilters: (filters) => void filtersOf(filters),
    authorise,
    read: async ({ scope, principal, projectId }, { filters, locale }) => {
      const { minutesId } = filtersOf(filters);
      return deps.database.withScope(scope, async (tx) => {
        await assertProject(settings, tx, projectId);
        await assertTakesPart(tx, projectId, principal.orgId);
        const row = await minutes.issued(tx, projectId, { minutesId });
        if (row === undefined) throw new ProjectNotFoundError();
        const { timeZone } = await settings.find(tx, projectId);
        const found = await presentMinutes(minutes, tx, row, {
          today: dubaiDateOf(deps.clock.now()),
          // Who waits for a copy is the chair's business and is not printed.
          runsSeries: false,
          mayGive: false,
          openStep: null,
          // Comments are the working notes of two companies and are not printed.
          comments: {
            rows: [],
            readerOrgId: principal.orgId,
            now: deps.clock.now(),
            mayAdd: false,
            mayResolve: false,
          },
        });
        return {
          table: tableOf(found, locale),
          truncated: false,
          page: {
            template: meetingMinutesV1,
            data: (heading) => pageData(found, timeZone, heading),
          },
        };
      });
    },
  };
}
