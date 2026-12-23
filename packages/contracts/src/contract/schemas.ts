import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { accessModeSchema, partyClassSchema } from '../tenancy/party-catalogue.js';
import {
  CONTRACT_FORMS,
  CONTRACT_KINDS,
  CONTRACT_ROLES,
  DELEGATED_ROLES,
  PRICING_BASES,
} from './values.js';
import { typedNumber, typedTitle } from '../typed-text.js';

/**
 * Wire shapes of the contract register (design `docs/design/contracts-minimal.md` §8). Amounts
 * appear in the value and delegation shapes only; every other shape carries none.
 */
const MAX_REFERENCE_LENGTH = 60;
const MAX_TITLE_LENGTH = 200;
const MAX_PARTIES = 20;
export const CONTRACT_PAGE_MAX = 200;
const CONTRACT_PAGE_DEFAULT = 100;

/** The longest base64url cursor: a reference of the register (200 characters, three bytes each). */
export const CONTRACT_CURSOR_MAX = 800;

const reference = moneyFreeText(typedNumber(MAX_REFERENCE_LENGTH));
const title = moneyFreeText(typedTitle(MAX_TITLE_LENGTH));
/** Integer minor units (conventions §7.4). */
const amountMinor = z.int().min(0);
const currency = z.string().regex(/^[A-Z]{3}$/);

export const contractPartySchema = z.strictObject({
  participantId: z.uuid(),
  role: z.enum(CONTRACT_ROLES),
});

export const contractSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  kind: z.enum(CONTRACT_KINDS),
  contractForm: z.enum(CONTRACT_FORMS).nullable(),
  pricingBasis: z.enum(PRICING_BASES).nullable(),
  parentContractId: z.uuid().nullable(),
  isPrimary: z.boolean(),
  reference: z.string(),
  title: z.string().nullable(),
  createdByParticipantId: z.uuid(),
  rowVersion: z.number().int(),
});

export const contractListQuerySchema = z.strictObject({
  kind: z.enum(CONTRACT_KINDS).optional(),
  parentContractId: z.uuid().optional(),
  participantId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(CONTRACT_PAGE_MAX).default(CONTRACT_PAGE_DEFAULT),
  cursor: z.string().max(CONTRACT_CURSOR_MAX).optional(),
});

/** A role on a contract with the company that holds it, by name. */
export const contractPartyViewSchema = z.object({
  participantId: z.uuid(),
  role: z.enum(CONTRACT_ROLES),
  organisationId: z.uuid(),
  organisationName: z.string(),
  organisationNameAr: z.string().nullable(),
});

export const contractListItemSchema = contractSchema.extend({
  parties: z.array(contractPartyViewSchema),
});

export const contractListSchema = z.object({
  items: z.array(contractListItemSchema),
  nextCursor: z.string().nullable(),
});

export const contractPartyListSchema = z.object({ items: z.array(contractPartyViewSchema) });

/** The companies of one project: a list with a hard limit and no paging. */
export const MAX_CONTRACT_PARTY_CHOICES = 500;

/** A company a writer may put on a contract. */
export const contractPartyChoiceSchema = z.object({
  participantId: z.uuid(),
  organisationId: z.uuid(),
  organisationName: z.string(),
  organisationNameAr: z.string().nullable(),
  partyClass: partyClassSchema,
  accessMode: accessModeSchema,
});

export const contractPartyChoiceListSchema = z.object({
  items: z.array(contractPartyChoiceSchema).max(MAX_CONTRACT_PARTY_CHOICES),
});

export const contractValueInputSchema = z.strictObject({
  currency,
  contractSumMinor: amountMinor,
  contractSumAedMinor: amountMinor,
});

export const contractValueSchema = z.object({
  currency,
  contractSumMinor: amountMinor,
  contractSumAedMinor: amountMinor,
  rowVersion: z.number().int(),
});

export const createContractSchema = z.strictObject({
  kind: z.enum(CONTRACT_KINDS),
  parentContractId: z.uuid().optional(),
  contractForm: z.enum(CONTRACT_FORMS).optional(),
  pricingBasis: z.enum(PRICING_BASES).optional(),
  /** Allocated from the `CTR` series when absent. */
  reference: reference.optional(),
  title: title.optional(),
  parties: z.array(contractPartySchema).min(2).max(MAX_PARTIES),
  commercial: contractValueInputSchema.optional(),
});

export const updateContractSchema = z
  .strictObject({
    reference: reference.optional(),
    title: title.nullable().optional(),
    contractForm: z.enum(CONTRACT_FORMS).nullable().optional(),
    pricingBasis: z.enum(PRICING_BASES).nullable().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    error: 'Name at least one field to change.',
  });

export const contractAuthorityInputSchema = z.strictObject({
  role: z.enum(DELEGATED_ROLES),
  delegationRef: z.uuid().nullable(),
  approvalLimitMinor: amountMinor.nullable(),
});

export const contractAuthorityListSchema = z.object({
  items: z.array(contractAuthorityInputSchema),
});

export type ContractParty = z.infer<typeof contractPartySchema>;
export type ContractPartyView = z.infer<typeof contractPartyViewSchema>;
export type ContractListItem = z.infer<typeof contractListItemSchema>;
export type ContractPartyChoice = z.infer<typeof contractPartyChoiceSchema>;
export type Contract = z.infer<typeof contractSchema>;
export type ContractListQuery = z.infer<typeof contractListQuerySchema>;
export type ContractList = z.infer<typeof contractListSchema>;
export type ContractValueInput = z.infer<typeof contractValueInputSchema>;
export type ContractValueView = z.infer<typeof contractValueSchema>;
export type CreateContract = z.infer<typeof createContractSchema>;
export type UpdateContract = z.infer<typeof updateContractSchema>;
export type ContractAuthority = z.infer<typeof contractAuthorityInputSchema>;
export type ContractAuthorityList = z.infer<typeof contractAuthorityListSchema>;
