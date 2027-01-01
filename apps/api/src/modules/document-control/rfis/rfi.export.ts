/**
 * The register of requests for information as a file: the screen's rows, through the screen's
 * right, its filters and its reading (ADR-0017 D4).
 */
import {
  type ExportLocale,
  listRfisQuerySchema,
  PROBLEM_CODES,
  type RfiResponse,
  type RfiState,
} from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { Database } from '../../../platform/database/database.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { ExportDataset, ExportFilters, ExportSeat, ExportTable } from '../../exports/index.js';
import { rfiAccess } from './rfi.access.js';
import { listRfis } from './rfi.list.js';
import { toRfiResponse } from './rfi.mapper.js';
import { RfiRepository } from './rfi.repository.js';
import { holdsOnSomeRequest } from './rfi.resource.js';

const TEXTS = {
  en: {
    title: 'Requests for information',
    number: 'Number',
    subject: 'Subject',
    state: 'State',
    holder: 'With',
    due: 'Answer due',
    unsent: 'Not sent yet',
  },
  ar: {
    title: 'طلبات المعلومات',
    number: 'الرقم',
    subject: 'الموضوع',
    state: 'الحالة',
    holder: 'لدى',
    due: 'موعد الرد',
    unsent: 'لم يُرسل بعد',
  },
} as const;

const STATES: Readonly<Record<RfiState, Readonly<Record<ExportLocale, string>>>> = {
  draft: { en: 'Draft', ar: 'مسودة' },
  open: { en: 'Open', ar: 'مفتوح' },
  clarification_requested: { en: 'Asked back', ar: 'طُلب توضيح' },
  answered: { en: 'Answered', ar: 'تم الرد' },
  closed: { en: 'Closed', ar: 'مغلق' },
  voided: { en: 'Withdrawn', ar: 'مسحوب' },
};

/** As the register's "With" column. */
function holderOf(rfi: RfiResponse): string | null {
  if (rfi.toBeSentAgain) return rfi.ownerOrganisationName;
  if (rfi.state === 'open') return rfi.addressedOrganisationName;
  if (rfi.state === 'closed' || rfi.state === 'voided') return null;
  return rfi.ownerOrganisationName;
}

export function rfiTable(rows: readonly RfiResponse[], locale: ExportLocale): ExportTable {
  const text = TEXTS[locale];
  return {
    title: text.title,
    columns: [
      { header: text.number, kind: 'token' },
      { header: text.subject, kind: 'text' },
      { header: text.state, kind: 'text' },
      { header: text.holder, kind: 'text' },
      { header: text.due, kind: 'date' },
    ],
    rows: rows.map((rfi) => [
      rfi.reference ?? text.unsent,
      rfi.subject,
      STATES[rfi.state][locale],
      holderOf(rfi),
      rfi.dueDate,
    ]),
  };
}

/** The list route's own schema, less its paging. */
function filtersOf(filters: ExportFilters) {
  const parsed = listRfisQuerySchema.omit({ limit: true, cursor: true }).safeParse(filters);
  if (!parsed.success) {
    throw new DomainError(
      PROBLEM_CODES.validationFailed,
      422,
      'These are not filters of this list.',
    );
  }
  return parsed.data;
}

/** The list route's right. */
function authorise({ principal, projectId }: ExportSeat): Promise<void> {
  if (holdsOnSomeRequest(principal, projectId, 'rfi:view')) return Promise.resolve();
  return Promise.reject(
    new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.'),
  );
}

export function rfiExport(deps: {
  readonly database: Pick<Database, 'withScope'>;
  readonly clock: Clock;
}): ExportDataset {
  const reading = { ...deps, repository: new RfiRepository() };
  return {
    id: 'rfis',
    module: 'document-control',
    checkFilters: (filters) => void filtersOf(filters),
    authorise,
    read: async ({ principal, projectId }, { filters, locale, limit }) => {
      const access = rfiAccess(principal, projectId);
      const { tenantId, userId, orgId } = principal;
      const page = await listRfis(reading, {
        caller: { tenantId, userId, orgId },
        projectId,
        access,
        query: { ...filtersOf(filters), limit },
      });
      const viewer = { access, now: deps.clock.now() };
      return {
        table: rfiTable(
          page.items.map((rfi) => toRfiResponse(rfi, viewer)),
          locale,
        ),
        truncated: page.next !== null,
      };
    },
  };
}
