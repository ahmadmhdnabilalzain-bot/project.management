import { z } from 'zod';
import { isCivilDate } from '../expr/index.js';
import { FIELD_KEY_PATTERN } from './keys.js';
import type { FormLimits } from './limits.js';
import { bilingualText } from './text.js';

const key = z
  .string()
  .regex(
    FIELD_KEY_PATTERN,
    'Keys are lower-case letters, digits and underscores, starting with a letter',
  );
/** Wire form of a number (design §3.3): a decimal string, never a JSON number. */
const decimalString = z
  .string()
  .regex(/^-?[0-9]{1,15}(\.[0-9]{1,6})?$/, 'Expected a decimal string such as "12.50"');
const civilDate = z.string().refine(isCivilDate, 'Expected a civil date YYYY-MM-DD');
const INSTANT = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z$/;
const instant = z.string().refine((value) => {
  const match = INSTANT.exec(value);
  return match !== null && isCivilDate(match[1] ?? '');
}, 'Expected a UTC instant YYYY-MM-DDTHH:mm:ss.sssZ');
const expression = z.string().min(1);
const permissionName = z
  .string()
  .regex(/^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*$/, 'Expected a permission such as "wir:inspect"');

/** Information classes a field may declare. R1 allows S0 and S1; the lint rejects the rest (FD-10). */
export const SENSITIVITIES = ['S0', 'S1', 'S2', 'S3', 'S4'] as const;

/**
 * The field union (design §2.4.2). Attributes are strict: an unknown property is an error,
 * so a typo in a definition is never silently ignored. Defaults (`reportable`, `sensitivity`,
 * `maxLength`) are applied by readers and are not written into the document.
 */
export function createFieldSchema(limits: FormLimits) {
  const label = bilingualText(limits.maxLabelLength);
  const help = bilingualText(limits.maxHelpLength);
  const shared = {
    key,
    label,
    help: help.optional(),
    visibleWhen: expression.optional(),
    reportable: z.boolean().optional(),
    searchable: z.boolean().optional(),
    sensitivity: z.enum(SENSITIVITIES).optional(),
    fact: z.boolean().optional(),
  };
  const answered = {
    ...shared,
    required: z.boolean().optional(),
    requiredWhen: expression.optional(),
  };
  const optionKey = key;

  return z.discriminatedUnion('type', [
    z.strictObject({
      ...answered,
      type: z.literal('text'),
      multiline: z.boolean().optional(),
      maxLength: z.number().int().min(1).max(limits.maxTextLength).optional(),
      format: z.enum(['plain', 'identifier']).optional(),
    }),
    z.strictObject({
      ...answered,
      type: z.literal('number'),
      scale: z.number().int().min(0).max(6).optional(),
      min: decimalString.optional(),
      max: decimalString.optional(),
      unit: key.optional(),
    }),
    z.strictObject({
      ...answered,
      type: z.literal('date'),
      min: civilDate.optional(),
      max: civilDate.optional(),
      notFuture: z.boolean().optional(),
    }),
    z.strictObject({
      ...answered,
      type: z.literal('datetime'),
      min: instant.optional(),
      max: instant.optional(),
      notFuture: z.boolean().optional(),
    }),
    z.strictObject({
      ...answered,
      type: z.literal('choice'),
      options: z
        .array(z.strictObject({ key: optionKey, label, retired: z.boolean().optional() }))
        .min(1)
        .max(limits.maxOptionsPerChoice),
      multiple: z.boolean().optional(),
      minSelected: z.number().int().min(0).optional(),
      maxSelected: z.number().int().min(1).optional(),
    }),
    z.strictObject({
      ...answered,
      type: z.literal('check'),
      allowNa: z.boolean().optional(),
      naRequiresReason: z.boolean().optional(),
      passValue: z.enum(['yes', 'no']).optional(),
      note: z.enum(['off', 'optional', 'required_on_fail', 'required_on_na']).optional(),
      photos: z.strictObject({ max: z.number().int().min(0).max(10) }).optional(),
    }),
    z.strictObject({
      ...answered,
      type: z.literal('attachment'),
      accept: z.enum(['image', 'any']).optional(),
      min: z.number().int().min(0).max(20).optional(),
      max: z.number().int().min(1).max(20).optional(),
      requireGeotag: z.boolean().optional(),
    }),
    z.strictObject({
      ...answered,
      type: z.literal('signature'),
      methods: z
        .array(z.enum(['drawn', 'typed']))
        .min(1)
        .max(2),
      signerPermission: permissionName,
      signerParty: key.optional(),
    }),
    z.strictObject({
      ...answered,
      type: z.literal('location'),
      minDepth: z.number().int().min(0).max(32).optional(),
      allowPin: z.boolean().optional(),
      primaryLocation: z.boolean().optional(),
    }),
    z.strictObject({
      ...shared,
      type: z.literal('computed'),
      result: z.enum(['number', 'text', 'boolean', 'date']),
      scale: z.number().int().min(0).max(6).optional(),
      expr: expression,
    }),
    z.strictObject({
      key,
      type: z.literal('info'),
      label,
      help: help.optional(),
      visibleWhen: expression.optional(),
    }),
  ]);
}
