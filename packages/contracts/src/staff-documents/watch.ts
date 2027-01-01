import { z } from 'zod';
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from './reference.js';

/**
 * What the screens read across a company's own papers: what is expired or falls due, and whose
 * papers the company holds (design sections 3.2 and 8.5).
 */

/** How far ahead the watch looks, and what a person's paper counts call due soon. */
export const EXPIRY_HORIZON_DAYS = 90;

export const expiryWatchQuerySchema = z.strictObject({
  withinDays: z.coerce.number().int().min(0).max(EXPIRY_HORIZON_DAYS).default(EXPIRY_HORIZON_DAYS),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
  cursor: z.string().min(1).max(300).optional(),
});
export type ExpiryWatchQuery = z.infer<typeof expiryWatchQuerySchema>;

export const expiryItemSchema = z.object({
  kind: z.enum(['person', 'company']),
  documentId: z.uuid(),
  typeCode: z.string(),
  expiryDate: z.string(),
  /** Whose paper: the company, or the person's employer. */
  companyOrganisationId: z.uuid(),
  personId: z.uuid().nullable(),
  personName: z.string().nullable(),
});
export type ExpiryItem = z.infer<typeof expiryItemSchema>;
export const expiryWatchSchema = z.object({
  data: z.array(expiryItemSchema),
  page: z.object({ limit: z.int(), nextCursor: z.string().nullable() }),
});
export type ExpiryWatch = z.infer<typeof expiryWatchSchema>;

export const heldCompanySchema = z.object({
  organisationId: z.uuid(),
  name: z.string(),
  nameAr: z.string().nullable(),
  /** The caller's own company; the others have no login and are held by it. */
  own: z.boolean(),
  /** Records can be added for it. `false`: only named by records made before it left. */
  current: z.boolean(),
  /** The trade licence's expiry, from the company's own record. `null`: none was entered. */
  licenceExpiry: z.string().nullable(),
});
export type HeldCompany = z.infer<typeof heldCompanySchema>;
export const heldCompaniesSchema = z.object({ data: z.array(heldCompanySchema) });
export type HeldCompanies = z.infer<typeof heldCompaniesSchema>;
