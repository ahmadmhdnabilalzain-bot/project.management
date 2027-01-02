/**
 * Wire shapes of the extension of time record (design variations-and-deviations §6 and §11.4).
 *
 * Every party of the project reads them, so they hold time and never money: no amount, no currency,
 * no key ending in `Minor`. That there is a cost is `hasCost`, and nothing else (L-086, L-090).
 */
import { z } from 'zod';
import { BLOCKER_CAUSE_CLASSES } from '../blockers/constants.js';
import { typedLine } from '../typed-line.js';
import { EARLY_WARNING_RECIPIENTS } from './values.js';
import { EOT_ACTIONS, EOT_LINK_RELATIONS, EOT_NEUTRAL_CAUSES, EOT_STATUSES } from './eot-values.js';

const MAX_TITLE = 200;
const MAX_CLAUSE = 100;
export const EOT_MAX_VARIATION_LINKS = 50;
export const EOT_PAGE_MAX = 100;
const EOT_PAGE_DEFAULT = 50;

const title = typedLine(MAX_TITLE);
const reference = typedLine(MAX_CLAUSE);
const date = z.iso.date();
/** The range is a rule with its own code (`EOT_DAYS_INVALID`), so the schema takes any integer. */
const days = z.int();

const variationLink = z.strictObject({
  variationId: z.uuid(),
  relation: z.enum(EOT_LINK_RELATIONS).default('results_from'),
});

const editable = {
  titleEn: title.nullable(),
  titleAr: title.nullable(),
  /** The same set as the cause of a site blocker: one vocabulary for who caused a delay. */
  causeParty: z.enum(BLOCKER_CAUSE_CLASSES),
  neutralCause: z.enum(EOT_NEUTRAL_CAUSES).nullable(),
  daysClaimed: days.nullable(),
  noticeServedOn: date.nullable(),
  noticeServedTo: z.enum(EARLY_WARNING_RECIPIENTS).nullable(),
  noticeClauseRef: reference.nullable(),
  entitlementClauseRef: reference.nullable(),
  climaticDataRef: reference.nullable(),
  hasCost: z.boolean(),
};

export const createEotClaimSchema = z
  .strictObject({
    contractId: z.uuid(),
    titleEn: editable.titleEn.default(null),
    titleAr: editable.titleAr.default(null),
    causeParty: editable.causeParty,
    neutralCause: editable.neutralCause.default(null),
    daysClaimed: editable.daysClaimed.default(null),
    entitlementClauseRef: editable.entitlementClauseRef.default(null),
    climaticDataRef: editable.climaticDataRef.default(null),
    hasCost: editable.hasCost.default(false),
    variationLinks: z.array(variationLink).max(EOT_MAX_VARIATION_LINKS).default([]),
  })
  .refine((body) => body.titleEn !== null || body.titleAr !== null, {
    path: ['titleEn'],
    error: 'Give a title in English or in Arabic.',
  })
  .refine((body) => (body.causeParty === 'neutral') === (body.neutralCause !== null), {
    path: ['neutralCause'],
    error: 'A neutral cause, and only a neutral cause, says which one it is.',
  })
  .refine(
    (body) =>
      new Set(body.variationLinks.map((link) => link.variationId)).size ===
      body.variationLinks.length,
    { path: ['variationLinks'], error: 'Name each variation once.' },
  );

export const editEotClaimSchema = z
  .strictObject(editable)
  .partial()
  .refine((body) => Object.keys(body).length > 0, { error: 'Change at least one field.' });

export const linkEotVariationSchema = variationLink;

/** The consultant's figure, before it approves the step. The range is `EOT_DAYS_INVALID`. */
export const determineEotClaimSchema = z.strictObject({ daysDetermined: days });

export const eotClaimSchema = z.strictObject({
  id: z.uuid(),
  contractId: z.uuid(),
  ref: z.string().nullable(),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  status: z.enum(EOT_STATUSES),
  causeParty: z.enum(BLOCKER_CAUSE_CLASSES),
  neutralCause: z.enum(EOT_NEUTRAL_CAUSES).nullable(),
  daysClaimed: z.int().nullable(),
  /** That there is a cost. Never how much. */
  hasCost: z.boolean(),
  raisedByOrganisationId: z.uuid(),
  createdAt: z.iso.datetime(),
  submittedAt: z.iso.datetime().nullable(),
  rowVersion: z.int(),
});

export const eotClaimDetailSchema = eotClaimSchema.extend({
  noticeServedOn: date.nullable(),
  noticeServedTo: z.enum(EARLY_WARNING_RECIPIENTS).nullable(),
  noticeClauseRef: z.string().nullable(),
  entitlementClauseRef: z.string().nullable(),
  climaticDataRef: z.string().nullable(),
  /** `null` until it is submitted. */
  ownerAcceptanceRequired: z.boolean().nullable(),
  /** `null` until the consultant decides. Its own draft figure is shown to nobody else. */
  daysDetermined: z.int().nullable(),
  /** The days the completion date moved by, once accepted. */
  daysAccepted: z.int().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  /** The review step the caller may decide now. */
  openStep: z.strictObject({ stepId: z.uuid(), rowVersion: z.int() }).nullable(),
  variationLinks: z.array(
    z.strictObject({ variationId: z.uuid(), relation: z.enum(EOT_LINK_RELATIONS) }),
  ),
  actions: z.array(z.enum(EOT_ACTIONS)),
});

export const eotClaimListQuerySchema = z.strictObject({
  status: z.enum(EOT_STATUSES).optional(),
  contractId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(EOT_PAGE_MAX).default(EOT_PAGE_DEFAULT),
  cursor: z.string().max(512).optional(),
});

export const eotClaimListSchema = z.strictObject({
  items: z.array(eotClaimSchema),
  nextCursor: z.string().nullable(),
});

export type CreateEotClaim = z.infer<typeof createEotClaimSchema>;
export type EditEotClaim = z.infer<typeof editEotClaimSchema>;
export type LinkEotVariation = z.infer<typeof linkEotVariationSchema>;
export type DetermineEotClaim = z.infer<typeof determineEotClaimSchema>;
export type EotClaim = z.infer<typeof eotClaimSchema>;
export type EotClaimDetail = z.infer<typeof eotClaimDetailSchema>;
export type EotClaimList = z.infer<typeof eotClaimListSchema>;
export type EotClaimListQuery = z.infer<typeof eotClaimListQuerySchema>;
