import { z } from 'zod';

/**
 * Result-field sensitivity (spec 01 §3.5). Widget results hold S0 and S1 only.
 * S2 (commercial) is allowed on CON widgets. S3 and S4 never appear in a widget.
 */
export const WIDGET_SENSITIVITIES = ['S0', 'S1', 'S2'] as const;
export const widgetSensitivitySchema = z.enum(WIDGET_SENSITIVITIES);
export type WidgetSensitivity = z.infer<typeof widgetSensitivitySchema>;

/** The metadata every result-schema leaf carries (design §2.1: "every field annotated"). */
export interface FieldAnnotation {
  readonly sensitivity: WidgetSensitivity;
  /**
   * Set only on a field whose name looks like an unscoped total (`total*`, `all*`)
   * and that is in fact computed over the viewer's visible records (§3.5 rule 2).
   */
  readonly scoped?: true;
}

const annotationSchema = z.object({
  sensitivity: widgetSensitivitySchema,
  scoped: z.literal(true).optional(),
});

/** Annotate one result field. The registry lint rejects a leaf without this. */
export function annotate<T extends z.ZodType>(schema: T, annotation: FieldAnnotation): T {
  return schema.meta({ ...annotation });
}

/** Read an annotation back, or `undefined` when the schema carries none or an invalid one. */
export function readAnnotation(schema: z.ZodType): FieldAnnotation | undefined {
  const parsed = annotationSchema.safeParse(schema.meta());
  if (!parsed.success) return undefined;
  return parsed.data.scoped === true
    ? { sensitivity: parsed.data.sensitivity, scoped: true }
    : { sensitivity: parsed.data.sensitivity };
}
