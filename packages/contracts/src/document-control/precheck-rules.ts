import { z } from 'zod';

/**
 * The checks run on a draft's files before it is sent (design 02 §2.4.7). The keys are a contract:
 * the review-hint run reads the findings by them. `stamp_present` comes with company stamps.
 */
export const PRECHECK_KEYS = [
  'title_block_present',
  'revision_scheme',
  'file_name_convention',
] as const;
export type PrecheckKey = (typeof PRECHECK_KEYS)[number];

export const PRECHECK_SEVERITIES = ['block', 'warn'] as const;
export type PrecheckSeverity = (typeof PRECHECK_SEVERITIES)[number];

/** `not_checkable`: the check could not run, for example on a scan. It never blocks. */
export const PRECHECK_RESULTS = ['pass', 'fail', 'not_checkable'] as const;
export type PrecheckResultValue = (typeof PRECHECK_RESULTS)[number];

export const PRECHECK_DETAIL_CODES = [
  'TITLE_BLOCK_FIELD_MISSING',
  'REVISION_NOT_IN_SCHEME',
  'REVISION_UNEXPECTED',
  'FILE_NAME_PATTERN_MISMATCH',
] as const;
export type PrecheckDetailCode = (typeof PRECHECK_DETAIL_CODES)[number];

export const TITLE_BLOCK_FIELDS = ['number', 'title', 'revision', 'date'] as const;
export type TitleBlockField = (typeof TITLE_BLOCK_FIELDS)[number];

/** Numeric `00`, alphabetic `A`, or preliminary then contract `P01`, `C01`. */
export const REVISION_SCHEMES = ['numeric', 'alphabetic', 'preliminary_contract'] as const;
export type RevisionScheme = (typeof REVISION_SCHEMES)[number];

/** A part of the sheet as fractions of it, from its bottom left. */
export const sheetRegionSchema = z
  .strictObject({
    x0: z.number().min(0).max(1),
    y0: z.number().min(0).max(1),
    x1: z.number().min(0).max(1),
    y1: z.number().min(0).max(1),
  })
  .refine((region) => region.x0 < region.x1 && region.y0 < region.y1, {
    error: 'The region is empty.',
  });
export type SheetRegion = z.infer<typeof sheetRegionSchema>;

export const FILE_NAME_PLACEHOLDERS = ['PROJ', 'ORG', 'DISC', 'TYPE', 'SEQ', 'REV', 'ANY'] as const;
export const MAX_FILE_NAME_PATTERN = 120;
