import { z } from 'zod';
import { ACCOUNT_TYPES, CONTROL_KINDS } from './books.schema.js';

/** Shapes of the routes of a company's books: opening them, and the chart of accounts. */

export const DEFAULT_ACCOUNT_LIMIT = 100;
export const MAX_ACCOUNT_LIMIT = 200;

const name = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((value) => !/\p{Cc}/u.test(value), 'Control characters are not allowed.');

const accountCode = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9.-]{0,19}$/);

/** The type each control account must have; the table holds the same pairs. */
const CONTROL_TYPES = {
  receivable: 'asset',
  payable: 'liability',
  bank: 'asset',
  output_tax: 'liability',
  input_tax: 'asset',
} as const;

const month = z.string().regex(/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/);

export const organisationParamSchema = z.uuid();
export const accountParamSchema = z.uuid();

export const openBooksSchema = z.strictObject({
  firstMonth: month,
  yearStartMonth: z.int().min(1).max(12).default(1),
});
export type OpenBooks = z.infer<typeof openBooksSchema>;

export const booksSchema = z.object({
  organisationId: z.uuid(),
  firstMonth: z.string(),
  yearStartMonth: z.int(),
  openedAt: z.string(),
  rowVersion: z.int(),
});
export type BooksResponse = z.infer<typeof booksSchema>;

export const accountSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  nameEn: z.string(),
  nameAr: z.string(),
  type: z.enum(ACCOUNT_TYPES),
  control: z.enum(CONTROL_KINDS).nullable(),
  requiresProject: z.boolean(),
  closed: z.boolean(),
  rowVersion: z.int(),
});
export type AccountResponse = z.infer<typeof accountSchema>;

export const listAccountsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_ACCOUNT_LIMIT).default(DEFAULT_ACCOUNT_LIMIT),
  cursor: z.string().min(1).max(100).optional(),
});
export type ListAccountsQuery = z.infer<typeof listAccountsQuerySchema>;

export const accountListSchema = z.object({
  data: z.array(accountSchema),
  page: z.object({ limit: z.int(), nextCursor: z.string().nullable() }),
});
export type AccountList = z.infer<typeof accountListSchema>;

/** A second retained earnings account is refused, so the kind is not offered. */
export const createAccountSchema = z
  .strictObject({
    code: accountCode,
    nameEn: name,
    nameAr: name,
    type: z.enum(ACCOUNT_TYPES),
    control: z.enum(CONTROL_KINDS).exclude(['retained_earnings']).nullable().default(null),
    requiresProject: z.boolean().default(false),
  })
  .refine(({ control, type }) => control === null || CONTROL_TYPES[control] === type, {
    path: ['type'],
    error: 'CONTROL_TYPE_MISMATCH',
  });
export type CreateAccount = z.infer<typeof createAccountSchema>;

/** Code, type and control kind stay as they were given: entries rest on them. */
export const patchAccountSchema = z
  .strictObject({
    nameEn: name.optional(),
    nameAr: name.optional(),
    requiresProject: z.boolean().optional(),
    closed: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Nothing to change.');
export type PatchAccount = z.infer<typeof patchAccountSchema>;
