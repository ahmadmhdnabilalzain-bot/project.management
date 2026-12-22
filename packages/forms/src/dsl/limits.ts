import { z } from 'zod';

/**
 * Definition limits (design forms-builder.md §2.7). Product defaults; the API's config
 * module may override them, and `parseFormLimits` is the only way to build a `FormLimits`.
 */
const positiveInt = z.number().int().positive().max(100_000_000);

export const formLimitsSchema = z.strictObject({
  /** Size of the definition document in bytes of UTF-8 JSON. */
  maxDocumentBytes: positiveInt.default(256 * 1024),
  maxFields: positiveInt.default(500),
  maxSections: positiveInt.default(50),
  maxOptionsPerChoice: positiveInt.default(100),
  maxLabelLength: positiveInt.default(200),
  maxHelpLength: positiveInt.default(1_000),
  maxMessageLength: positiveInt.default(300),
  /** Rows of one repeating section. */
  maxRepeatRows: positiveInt.default(200),
  /** Fields a form may expose to the workflow engine (design §6.2). */
  maxFacts: positiveInt.default(20),
  /** Size of one answers document in bytes of UTF-8 JSON. */
  maxAnswersBytes: positiveInt.default(512 * 1024),
  /** Rows of all repeating sections of one submission together. */
  maxSubmissionRows: positiveInt.default(1_000),
  /** Attachments and check photos of one submission together. */
  maxSubmissionAttachments: positiveInt.default(200),
  /** Problems listed for one answers document. One more entry says that there are more. */
  maxIssues: positiveInt.default(200),
  /** Default and ceiling of a text field's `maxLength`. */
  maxTextLength: positiveInt.default(10_000),
});

export type FormLimits = z.infer<typeof formLimitsSchema>;

/** Validates overrides and fills defaults. Throws a ZodError naming the bad key. */
export function parseFormLimits(overrides: Partial<FormLimits> = {}): FormLimits {
  return Object.freeze(formLimitsSchema.parse(overrides, { jitless: true }));
}

export const DEFAULT_FORM_LIMITS: FormLimits = parseFormLimits();
