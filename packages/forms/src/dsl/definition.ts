import { z } from 'zod';
import { createFieldSchema } from './fields.js';
import { DEFINITION_KEY_PATTERN, FIELD_KEY_PATTERN } from './keys.js';
import type { FormLimits } from './limits.js';
import { DEFAULT_FORM_LIMITS } from './limits.js';
import { bilingualText } from './text.js';

/** The DSL version this package writes and reads (design §2.4, `schema`). */
export const FORM_DSL_SCHEMA_VERSION = 1;

const key = z
  .string()
  .regex(
    FIELD_KEY_PATTERN,
    'Keys are lower-case letters, digits and underscores, starting with a letter',
  );

/** A reference to something another module owns (a party class, a host record type). */
const catalogueName = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);

/** Builds the definition schema for a set of limits (design §2.4, §2.7). */
export function createDefinitionSchema(limits: FormLimits) {
  const field = createFieldSchema(limits);
  const section = z.strictObject({
    key,
    title: bilingualText(limits.maxLabelLength),
    visibleWhen: z.string().min(1).optional(),
    rules: z
      .array(
        z.strictObject({
          expr: z.string().min(1),
          message: bilingualText(limits.maxMessageLength),
        }),
      )
      .optional(),
    repeat: z
      .strictObject({
        min: z.number().int().min(0),
        max: z.number().int().min(1).max(limits.maxRepeatRows),
        rowLabelField: key.optional(),
      })
      .optional(),
    fields: z.array(field).min(1),
  });

  return z.strictObject({
    schema: z.literal(FORM_DSL_SCHEMA_VERSION),
    key: z.string().regex(DEFINITION_KEY_PATTERN, 'Definition keys look like "quality.wir.rebar"'),
    title: bilingualText(limits.maxLabelLength),
    /** An open vocabulary (`checklist`, ...) until the leader fixes a catalogue (open question FQ-11). */
    kind: catalogueName,
    critical: z.boolean().optional(),
    commercialScope: z.enum(['none', 'contract']).optional(),
    bind: z.discriminatedUnion('mode', [
      z.strictObject({
        mode: z.literal('standalone'),
        workflowTemplateKey: z
          .string()
          .regex(/^[a-z0-9][a-z0-9_.]{0,63}$/)
          .optional(),
      }),
      z.strictObject({
        mode: z.literal('embedded'),
        host: catalogueName,
        slots: z.array(key).min(1).max(8),
      }),
    ]),
    audience: z.strictObject({ parties: z.array(catalogueName).min(1).max(32) }),
    facts: z.array(key).max(limits.maxFacts).optional(),
    sections: z.array(section).min(1).max(limits.maxSections),
  });
}

const cache = new WeakMap<FormLimits, ReturnType<typeof createDefinitionSchema>>();

/** One schema per limits object, built once. */
export function definitionSchemaFor(limits: FormLimits) {
  const cached = cache.get(limits);
  if (cached !== undefined) return cached;
  const created = createDefinitionSchema(limits);
  cache.set(limits, created);
  return created;
}

export const formDefinitionSchema = definitionSchemaFor(DEFAULT_FORM_LIMITS);

export type FormDefinition = z.infer<typeof formDefinitionSchema>;
export type FormSection = FormDefinition['sections'][number];
export type FormField = FormSection['fields'][number];
export type FieldType = FormField['type'];
export type FormFieldOf<T extends FieldType> = Extract<FormField, { type: T }>;
