/**
 * Wire shapes of bonds and insurance (`docs/design/commercial.md`). A record says what exists and
 * until when, and every party of the contract reads it. Its amounts and numbers are shapes of their
 * own, answered to the two contracting parties and to nobody else (L-062).
 */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { typedTitle } from '../typed-text.js';
import {
  BOND_KINDS,
  INSURANCE_CLASSES,
  SECURITY_END_STATUSES,
  SECURITY_STATUSES,
} from './values.js';

export const SECURITY_LIST_MAX = 200;
export const SECURITY_NAME_MAX = 200;
export const SECURITY_NUMBER_MAX = 80;
/** Whole fils. The largest amount a security holds, well inside an exact integer. */
export const SECURITY_AMOUNT_MAX = 9_000_000_000_000_000;

/** A name or a reason every party reads: no amount in it. */
const shared = moneyFreeText(typedTitle(SECURITY_NAME_MAX));

const amount = z.int().min(0).max(SECURITY_AMOUNT_MAX);
const currency = z.string().regex(/^[A-Z]{3}$/);

export const createBondSchema = z
  .strictObject({
    contractId: z.uuid(),
    kind: z.enum(BOND_KINDS),
    issuerName: shared,
    issuedOn: z.iso.date(),
    expiresOn: z.iso.date(),
    /** The day the contract needs it to be good until; a bond that ends sooner shows as short. */
    requiredUntil: z.iso.date().optional(),
  })
  .refine((bond) => bond.expiresOn >= bond.issuedOn, {
    path: ['expiresOn'],
    error: 'must not be before the issue date',
  });
export type CreateBond = z.infer<typeof createBondSchema>;

export const createPolicySchema = z
  .strictObject({
    contractId: z.uuid(),
    class: z.enum(INSURANCE_CLASSES),
    insurerName: shared,
    insuredParties: shared,
    startsOn: z.iso.date(),
    expiresOn: z.iso.date(),
  })
  .refine((policy) => policy.expiresOn >= policy.startsOn, {
    path: ['expiresOn'],
    error: 'must not be before the start date',
  });
export type CreatePolicy = z.infer<typeof createPolicySchema>;

export const extendSecuritySchema = z.strictObject({ expiresOn: z.iso.date(), reason: shared });
export type ExtendSecurity = z.infer<typeof extendSecuritySchema>;

export const endSecuritySchema = z.strictObject({
  status: z.enum(SECURITY_END_STATUSES),
  reason: shared,
});
export type EndSecurity = z.infer<typeof endSecuritySchema>;

export const bondValueInputSchema = z.strictObject({
  currency,
  valueMinor: amount,
  bondNumber: z.string().trim().min(1).max(SECURITY_NUMBER_MAX),
});
export type BondValueInput = z.infer<typeof bondValueInputSchema>;

export const bondValueSchema = bondValueInputSchema.extend({ rowVersion: z.int().min(1) });
export type BondValue = z.infer<typeof bondValueSchema>;

export const policyValueInputSchema = z.strictObject({
  currency,
  policyNumber: z.string().trim().min(1).max(SECURITY_NUMBER_MAX),
  limitMinor: amount,
  deductibleMinor: amount,
  premiumMinor: amount,
});
export type PolicyValueInput = z.infer<typeof policyValueInputSchema>;

export const policyValueSchema = policyValueInputSchema.extend({ rowVersion: z.int().min(1) });
export type PolicyValue = z.infer<typeof policyValueSchema>;

const extension = z.strictObject({
  expiresOn: z.iso.date(),
  previousExpiresOn: z.iso.date(),
  reason: z.string(),
  recordedOn: z.iso.date(),
});

/** What a bond and a policy share. */
const security = {
  id: z.uuid(),
  contractId: z.uuid(),
  contractReference: z.string(),
  expiresOn: z.iso.date(),
  status: z.enum(SECURITY_STATUSES),
  /** Whole days from today in the UAE; negative once expired. */
  daysLeft: z.int(),
  /** It ends before the day the contract needs it to, or before the completion date. */
  short: z.boolean(),
  rowVersion: z.int().min(1),
};

export const bondSchema = z.strictObject({
  ...security,
  kind: z.enum(BOND_KINDS),
  issuerName: z.string(),
  issuedOn: z.iso.date(),
  requiredUntil: z.iso.date().nullable(),
});
export type Bond = z.infer<typeof bondSchema>;

export const policySchema = z.strictObject({
  ...security,
  class: z.enum(INSURANCE_CLASSES),
  insurerName: z.string(),
  insuredParties: z.string(),
  startsOn: z.iso.date(),
});
export type InsurancePolicy = z.infer<typeof policySchema>;

const detail = {
  extensions: z.array(extension),
  endReason: z.string().nullable(),
  /** The day the latest warning of the present expiry was raised; `null` when none was. */
  lastWarningOn: z.iso.date().nullable(),
  /** What this person may do to it now. */
  canEdit: z.boolean(),
  canEnd: z.boolean(),
  /** Whether the amounts may be asked for at all. It says nothing about whether any were entered. */
  showsValue: z.boolean(),
};

export const bondDetailSchema = bondSchema.extend(detail);
export type BondDetail = z.infer<typeof bondDetailSchema>;

export const policyDetailSchema = policySchema.extend(detail);
export type PolicyDetail = z.infer<typeof policyDetailSchema>;

/** A contract the caller may record a security under. */
const contractChoice = z.strictObject({
  id: z.uuid(),
  reference: z.string(),
  title: z.string().nullable(),
});

const list = <T extends z.ZodType>(item: T) =>
  z.strictObject({
    items: z.array(item).max(SECURITY_LIST_MAX),
    truncated: z.boolean(),
    contractChoices: z.array(contractChoice),
  });

export const bondListSchema = list(bondSchema);
export type BondList = z.infer<typeof bondListSchema>;

export const policyListSchema = list(policySchema);
export type PolicyList = z.infer<typeof policyListSchema>;
