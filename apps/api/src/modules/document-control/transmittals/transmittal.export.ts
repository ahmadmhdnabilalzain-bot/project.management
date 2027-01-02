/**
 * The register of transmittals as a file: the screen's rows, through the screen's right, its
 * filters and its reading (ADR-0017 D4).
 */
import {
  type ExportLocale,
  listTransmittalsQuerySchema,
  PROBLEM_CODES,
  type Transmittal,
} from '@pm/contracts';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { Database } from '../../../platform/database/database.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { ExportDataset, ExportFilters, ExportSeat, ExportTable } from '../../exports/index.js';
import { holdsOnSomeRecord } from '../route-resource.js';
import { transmittalAccess } from './transmittal.access.js';
import { listTransmittals } from './transmittal.list.js';
import { TransmittalRepository } from './transmittal.repository.js';

const TEXTS = {
  en: {
    title: 'Transmittals',
    number: 'Number',
    issued: 'Sent on',
    purpose: 'Purpose',
    from: 'From',
    to: 'To',
    due: 'Answer wanted by',
    acknowledged: 'Acknowledged',
    of: 'of',
    separator: ', ',
    void: 'Void',
  },
  ar: {
    title: 'مذكرات الإرسال',
    number: 'الرقم',
    issued: 'تاريخ الإرسال',
    purpose: 'الغرض',
    from: 'من',
    to: 'إلى',
    due: 'الرد المطلوب قبل',
    acknowledged: 'تأكيد الاستلام',
    of: 'من',
    separator: '، ',
    void: 'ملغاة',
  },
} as const;

const PURPOSES: Readonly<Record<Transmittal['purpose'], Readonly<Record<ExportLocale, string>>>> = {
  for_information: { en: 'For information', ar: 'للعلم' },
  for_approval: { en: 'For approval', ar: 'للاعتماد' },
  for_construction: { en: 'For construction', ar: 'للتنفيذ' },
  for_record: { en: 'For record', ar: 'للحفظ' },
};

const nameOf = (company: Transmittal['from'], locale: ExportLocale): string =>
  (locale === 'ar' ? company.nameAr : null) ?? company.name;

export function transmittalTable(rows: readonly Transmittal[], locale: ExportLocale): ExportTable {
  const text = TEXTS[locale];
  return {
    title: text.title,
    columns: [
      { header: text.number, kind: 'token' },
      { header: text.issued, kind: 'date' },
      { header: text.purpose, kind: 'text' },
      { header: text.from, kind: 'text' },
      { header: text.to, kind: 'text' },
      { header: text.due, kind: 'date' },
      { header: text.acknowledged, kind: 'text' },
    ],
    rows: rows.map((row) => {
      const acknowledged = row.recipients.filter((entry) => entry.acknowledgedAt !== null);
      const purpose = PURPOSES[row.purpose][locale];
      return [
        row.ref,
        row.issuedAt === null ? null : dubaiDateOf(new Date(row.issuedAt)),
        row.state === 'void' ? `${purpose} (${text.void})` : purpose,
        nameOf(row.from, locale),
        row.recipients.map((entry) => nameOf(entry, locale)).join(text.separator),
        row.responseRequiredBy,
        `${String(acknowledged.length)} ${text.of} ${String(row.recipients.length)}`,
      ];
    }),
  };
}

/** The list route's own schema, less its paging. */
function filtersOf(filters: ExportFilters) {
  const parsed = listTransmittalsQuerySchema.omit({ limit: true, cursor: true }).safeParse(filters);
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
  if (holdsOnSomeRecord(principal, projectId, 'transmittal:view')) return Promise.resolve();
  return Promise.reject(
    new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.'),
  );
}

export function transmittalExport(deps: {
  readonly database: Pick<Database, 'withScope'>;
}): ExportDataset {
  const reading = { ...deps, repository: new TransmittalRepository() };
  return {
    id: 'transmittals',
    module: 'document-control',
    checkFilters: (filters) => void filtersOf(filters),
    authorise,
    read: async ({ principal, projectId }, { filters, locale, limit }) => {
      const { tenantId, userId, orgId } = principal;
      const reader = {
        tenantId,
        userId,
        orgId,
        suspended: principal.suspended === true,
        projectId,
        access: transmittalAccess(principal, projectId),
      };
      const page = await listTransmittals(reading, reader, { ...filtersOf(filters), limit });
      return { table: transmittalTable(page.items, locale), truncated: page.next !== null };
    },
  };
}
