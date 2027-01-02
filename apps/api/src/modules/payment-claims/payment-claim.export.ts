/**
 * The claim tracker as a file: the screen's rows through the screen's reading. The list carries no
 * amount for anyone (L-062), so the file has no amount column to fill.
 */
import {
  type ExportLocale,
  PROBLEM_CODES,
  type PaymentClaim,
  type PaymentClaimStage,
} from '@pm/contracts';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import type { ExportDataset, ExportSeat, ExportTable } from '../exports/index.js';
import type { ClaimCaller, ClaimDecisions } from './payment-claim.decisions.js';
import { listClaimsShown } from './payment-claim.list.js';

const TEXTS = {
  en: {
    title: 'Payment claims',
    contract: 'Contract',
    number: 'Claim',
    contractor: 'Contractor',
    to: 'Period to',
    stage: 'Status',
    holder: 'With',
    due: 'Due',
    late: 'Days late',
  },
  ar: {
    title: 'مطالبات الدفع',
    contract: 'العقد',
    number: 'المطالبة',
    contractor: 'المقاول',
    to: 'نهاية الفترة',
    stage: 'الحالة',
    holder: 'لدى',
    due: 'الاستحقاق',
    late: 'أيام التأخير',
  },
} as const;

const STAGES: Readonly<Record<PaymentClaimStage, Readonly<Record<ExportLocale, string>>>> = {
  draft: { en: 'Draft', ar: 'مسودة' },
  submitted: { en: 'Submitted', ar: 'مقدمة' },
  under_review: { en: 'Under review', ar: 'قيد المراجعة' },
  certified: { en: 'Certified', ar: 'معتمدة' },
  client_query: { en: 'Client query', ar: 'استفسار المالك' },
  client_approved: { en: 'Approved by the client', ar: 'اعتمدها المالك' },
  returned: { en: 'Returned', ar: 'أعيدت' },
  paid: { en: 'Paid', ar: 'مسددة' },
};

const nameIn = (
  company: { organisationName: string; organisationNameAr?: string | null },
  locale: ExportLocale,
): string =>
  locale === 'ar'
    ? (company.organisationNameAr ?? company.organisationName)
    : company.organisationName;

export function paymentClaimTable(
  claims: readonly PaymentClaim[],
  locale: ExportLocale,
): ExportTable {
  const text = TEXTS[locale];
  return {
    title: text.title,
    columns: [
      { header: text.contract, kind: 'token' },
      { header: text.number, kind: 'integer' },
      { header: text.contractor, kind: 'text' },
      { header: text.to, kind: 'date' },
      { header: text.stage, kind: 'text' },
      { header: text.holder, kind: 'text' },
      { header: text.due, kind: 'date' },
      { header: text.late, kind: 'integer' },
    ],
    rows: claims.map((claim) => [
      claim.contractReference,
      claim.claimNo,
      nameIn(claim.contractor, locale),
      claim.periodTo,
      STAGES[claim.stage][locale],
      claim.holder === null ? null : nameIn(claim.holder, locale),
      claim.dueOn,
      claim.daysLate,
    ]),
  };
}

export function paymentClaimExport(deps: {
  readonly database: Pick<Database, 'withScope'>;
  readonly decisions: Pick<ClaimDecisions, 'require'>;
  readonly clock: Clock;
}): ExportDataset {
  const caller = ({ principal, projectId, scope }: ExportSeat): ClaimCaller => ({
    principal,
    projectId,
    participantId: scope.participantId,
  });
  /** Seeing the list and taking a copy of it are two rights (ADR-0017 D7). */
  const require = async (tx: TenantTransaction, seat: ExportSeat): Promise<void> => {
    await deps.decisions.require(tx, caller(seat), 'ipc:view');
    await deps.decisions.require(tx, caller(seat), 'ipc:export');
  };
  return {
    id: 'payment-claims',
    module: 'payment-claims',
    checkFilters: (filters) => {
      if (Object.keys(filters).length === 0) return;
      throw new DomainError(PROBLEM_CODES.validationFailed, 422, 'This list has no filters.');
    },
    authorise: (seat) => deps.database.withScope(seat.scope, (tx) => require(tx, seat)),
    read: (seat, { locale, limit }) =>
      deps.database.withScope(seat.scope, async (tx) => {
        await require(tx, seat);
        const list = await listClaimsShown(tx, caller(seat), deps, limit);
        return { table: paymentClaimTable(list.items, locale), truncated: list.truncated };
      }),
  };
}
