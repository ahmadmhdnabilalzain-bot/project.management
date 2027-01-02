/**
 * Wire shapes of contract terms, notices and events. A term that states an amount or a percentage
 * of the value has shapes of its own, answered to the two contracting parties only (L-062). Nothing
 * here says that a claim is barred: dates are recorded as facts (R-47).
 */
import { z } from 'zod';
import {
  MONEY_GUARD_ISSUE_MARKER,
  MONEY_IN_TEXT_MESSAGE,
  moneyFreeText,
} from '../money-guard/zod.js';
import { INVISIBLE_MARK, normaliseForMoneyScan } from '../money-guard/normalize.js';
import { readingsOf } from '../money-guard/scan.js';
import { typedTitle } from '../typed-text.js';
import {
  CONTRACT_EVENT_KINDS,
  MOBILISATION_KINDS,
  isPeriodTerm,
  isRateTerm,
  MONEY_TERM_KEYS,
  NOTICE_CLOSE_STATUSES,
  NOTICE_KINDS,
  NOTICE_STATUSES,
  PAYMENT_DUE_BASES,
  PERIOD_TERM_KEYS,
  TERM_KEYS,
} from './values.js';

export const NOTICE_LIST_MAX = 200;
export const NOTICE_RECIPIENTS_MAX = 8;
export const TERM_TEXT_MAX = 200;
export const TERM_CLAUSE_MAX = 60;
export const TERM_DAYS_MAX = 3650;
export const NOTICE_SUBJECT_MAX = 200;
const FULL_RATE_BASIS_POINTS = 10_000;
/** Whole fils, well inside an exact integer. */
const AMOUNT_MAX = 9_000_000_000_000_000;

/**
 * A rate said as a sign or a word, in English or Arabic. Matches "10%", "5pct", "5 per  cent",
 * "250 bps" and "عشرة بالمئه"; rejects "clause 20.1", "bp station" and "supercentre".
 */
const RATE_IN_TEXT =
  /[%٪‰؉]|(?<!\p{L})(?:per[\s-]*cent(?:age)?|pct|bps|basis[\s-]*points?)(?!\p{L})|\d\s*bp(?!\p{L})|(?:بال|في[\s]*ال)[\s]*(?:م[ئا]?[ئي]?[هة])/iu;

/**
 * Read as the money guard reads it, so invisible marks, Arabic diacritics and styled letters hide
 * nothing. A mark between two letters may stand inside a word or for a space: both are tried.
 */
const saysARate = (value: string): boolean =>
  readingsOf(value).some((forms) => {
    const { text } = normaliseForMoneyScan(value, forms);
    return ['', ' '].some((as) => RATE_IN_TEXT.test(text.replaceAll(INVISIBLE_MARK, as)));
  });

/**
 * Text every party reads: no amount in it and, unlike other free text, no rate either, because a
 * rate of the contract value is money here (spec 05 section 3.3).
 */
const shared = (max: number) =>
  moneyFreeText(typedTitle(max)).superRefine((value, context) => {
    if (saysARate(value)) {
      context.addIssue({
        code: 'custom',
        message: MONEY_IN_TEXT_MESSAGE,
        params: { [MONEY_GUARD_ISSUE_MARKER]: 'contract_rate' },
      });
    }
  });
const clause = shared(TERM_CLAUSE_MAX);

export const createTermSchema = z
  .strictObject({
    key: z.enum(TERM_KEYS),
    days: z.int().min(1).max(TERM_DAYS_MAX).optional(),
    text: shared(TERM_TEXT_MAX).optional(),
    effectiveFrom: z.iso.date(),
    clause,
  })
  .superRefine((term, context) => {
    const wantsDays = isPeriodTerm(term.key);
    if (wantsDays !== (term.days !== undefined)) {
      context.addIssue({ code: 'custom', path: ['days'], message: 'belongs to a period only' });
    }
    if (wantsDays === (term.text !== undefined)) {
      context.addIssue({ code: 'custom', path: ['text'], message: 'belongs to a wording only' });
    }
    const isBasis = (PAYMENT_DUE_BASES as readonly string[]).includes(term.text ?? '');
    if (term.key === 'payment_due_basis' && !isBasis) {
      context.addIssue({ code: 'custom', path: ['text'], message: 'is not a due basis' });
    }
  });
export type CreateTerm = z.infer<typeof createTermSchema>;

export const createMoneyTermSchema = z
  .strictObject({
    key: z.enum(MONEY_TERM_KEYS),
    basisPoints: z.int().min(0).max(FULL_RATE_BASIS_POINTS).optional(),
    amountMinor: z.int().min(0).max(AMOUNT_MAX).optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    effectiveFrom: z.iso.date(),
    clause,
  })
  .superRefine((term, context) => {
    const isRate = isRateTerm(term.key);
    if (isRate !== (term.basisPoints !== undefined)) {
      context.addIssue({ code: 'custom', path: ['basisPoints'], message: 'belongs to a rate' });
    }
    for (const path of ['amountMinor', 'currency'] as const) {
      if (isRate === (term[path] !== undefined)) {
        context.addIssue({ code: 'custom', path: [path], message: 'belongs to an amount' });
      }
    }
  });
export type CreateMoneyTerm = z.infer<typeof createMoneyTermSchema>;

export const termSchema = z.object({
  id: z.uuid(),
  key: z.enum(TERM_KEYS),
  days: z.number().int().nullable(),
  text: z.string().nullable(),
  effectiveFrom: z.iso.date(),
  clause: z.string(),
  /** The one in force today for its key. */
  inForce: z.boolean(),
});
export type Term = z.infer<typeof termSchema>;

export const termListSchema = z.object({
  items: z.array(termSchema),
  canAdd: z.boolean(),
  /** Whether the caller may ask for the money terms. */
  showsMoney: z.boolean(),
});
export type TermList = z.infer<typeof termListSchema>;

export const moneyTermSchema = z.object({
  id: z.uuid(),
  key: z.enum(MONEY_TERM_KEYS),
  basisPoints: z.number().int().nullable(),
  amountMinor: z.number().int().nullable(),
  currency: z.string().nullable(),
  effectiveFrom: z.iso.date(),
  clause: z.string(),
  inForce: z.boolean(),
});
export type MoneyTerm = z.infer<typeof moneyTermSchema>;

export const moneyTermListSchema = z.object({ items: z.array(moneyTermSchema) });
export type MoneyTermList = z.infer<typeof moneyTermListSchema>;

export const createNoticeSchema = z.strictObject({
  contractId: z.uuid(),
  kind: z.enum(NOTICE_KINDS),
  subject: shared(NOTICE_SUBJECT_MAX),
  clause,
  servedOn: z.iso.date(),
  /** Participants on the contract, never the sender. */
  servedTo: z
    .array(z.uuid())
    .min(1)
    .max(NOTICE_RECIPIENTS_MAX)
    .refine((ids) => new Set(ids).size === ids.length, { error: 'names a company twice' }),
  /** The period of the contract the reply is counted with; without it no due date is set. */
  replyPeriod: z.enum(PERIOD_TERM_KEYS).optional(),
});
export type CreateNotice = z.infer<typeof createNoticeSchema>;

export const closeNoticeSchema = z.strictObject({
  status: z.enum(NOTICE_CLOSE_STATUSES),
  on: z.iso.date(),
});
export type CloseNotice = z.infer<typeof closeNoticeSchema>;

/** A company on the contract, by both its names. */
export const noticeCompanySchema = z.object({
  participantId: z.uuid(),
  name: z.string(),
  nameAr: z.string().nullable(),
});
export type NoticeCompany = z.infer<typeof noticeCompanySchema>;

export const noticeSchema = z.object({
  id: z.uuid(),
  contractId: z.uuid(),
  contractReference: z.string(),
  /** Per contract, in the order recorded. */
  number: z.number().int(),
  kind: z.enum(NOTICE_KINDS),
  subject: z.string(),
  clause: z.string(),
  servedOn: z.iso.date(),
  servedBy: noticeCompanySchema,
  servedTo: z.array(noticeCompanySchema),
  replyDueOn: z.iso.date().nullable(),
  status: z.enum(NOTICE_STATUSES),
  closedOn: z.iso.date().nullable(),
  /** Open and past its due date. A fact about dates, not about any right. */
  overdue: z.boolean(),
  rowVersion: z.number().int(),
});
export type Notice = z.infer<typeof noticeSchema>;

export const noticeDetailSchema = noticeSchema.extend({
  canMarkReplied: z.boolean(),
  canWithdraw: z.boolean(),
});
export type NoticeDetail = z.infer<typeof noticeDetailSchema>;

/** A contract the caller may serve a notice under, with the companies it may name. */
export const noticeContractSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  title: z.string().nullable(),
  /** The others on the contract: whom a notice may be served on. */
  parties: z.array(noticeCompanySchema),
});

export const noticeListSchema = z.object({
  items: z.array(noticeSchema),
  truncated: z.boolean(),
  contractChoices: z.array(noticeContractSchema),
});
export type NoticeList = z.infer<typeof noticeListSchema>;

export const createContractEventSchema = z.strictObject({
  kind: z.enum(CONTRACT_EVENT_KINDS),
  on: z.iso.date(),
  note: shared(TERM_TEXT_MAX).optional(),
});
export type CreateContractEvent = z.infer<typeof createContractEventSchema>;

export const contractEventSchema = z.object({
  id: z.uuid(),
  kind: z.enum(CONTRACT_EVENT_KINDS),
  on: z.iso.date(),
  note: z.string().nullable(),
  recordedOn: z.iso.date(),
  /** The latest record of its kind: an earlier one was corrected by it. */
  current: z.boolean(),
});
export type ContractEvent = z.infer<typeof contractEventSchema>;

export const contractEventListSchema = z.object({
  items: z.array(contractEventSchema),
  canAdd: z.boolean(),
});
export type ContractEventList = z.infer<typeof contractEventListSchema>;

export const createMobilisationItemSchema = z.strictObject({
  kind: z.enum(MOBILISATION_KINDS),
  title: shared(TERM_TEXT_MAX),
  dueOn: z.iso.date(),
});
export type CreateMobilisationItem = z.infer<typeof createMobilisationItemSchema>;

/** The whole of what may change. A wrong title is withdrawn and recorded anew. */
export const updateMobilisationItemSchema = z.strictObject({
  dueOn: z.iso.date(),
  doneOn: z.iso.date().nullable(),
  /** No longer needed, or recorded by mistake: it stays on record and is never late. */
  withdrawn: z.boolean(),
});
export type UpdateMobilisationItem = z.infer<typeof updateMobilisationItemSchema>;

export const mobilisationItemSchema = z.object({
  id: z.uuid(),
  kind: z.enum(MOBILISATION_KINDS),
  title: z.string(),
  dueOn: z.iso.date(),
  /** The date first set, which a later change of `dueOn` leaves as it was. */
  firstDueOn: z.iso.date(),
  doneOn: z.iso.date().nullable(),
  withdrawn: z.boolean(),
  /** Still open after its due date. */
  late: z.boolean(),
  /** Done, but after its due date. */
  doneLate: z.boolean(),
  rowVersion: z.number().int(),
});
export type MobilisationItem = z.infer<typeof mobilisationItemSchema>;

export const mobilisationListSchema = z.object({
  items: z.array(mobilisationItemSchema),
  canAdd: z.boolean(),
  canEdit: z.boolean(),
});
export type MobilisationList = z.infer<typeof mobilisationListSchema>;
