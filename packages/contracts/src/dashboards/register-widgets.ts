import { z } from 'zod';
import { annotate } from './sensitivity.js';

/**
 * The results of the register widgets: W05 (open RFIs), W06 (submittals) and W27 (drawings). A
 * headline figure and a few named figures under it. Every figure counts only records that the
 * caller's own register would list, so there is no total of anything they cannot open.
 */
export const REGISTER_FIGURES = {
  W05: ['awaitingAnswer', 'clarification', 'answered', 'overdue'],
  W06: ['sentBack', 'approved', 'reviewLate'],
  W27: ['published', 'inProgress'],
} as const;

export type RegisterWidgetId = keyof typeof REGISTER_FIGURES;

const figure = () => annotate(z.number().int().nonnegative(), { sensitivity: 'S1' });

const registerWidgetSchemaOf = <const K extends readonly [string, ...string[]]>(keys: K) =>
  z.strictObject({
    /** W05: open requests. W06: submittals in review. W27: drawings in the register. */
    value: figure(),
    figures: z
      .array(
        z.strictObject({
          key: annotate(z.enum(keys), { sensitivity: 'S0' }),
          value: figure(),
        }),
      )
      .max(keys.length),
  });

export const rfiStatusWidgetSchema = registerWidgetSchemaOf(REGISTER_FIGURES.W05);
export const submittalStatusWidgetSchema = registerWidgetSchemaOf(REGISTER_FIGURES.W06);
export const drawingStatusWidgetSchema = registerWidgetSchemaOf(REGISTER_FIGURES.W27);

export interface RegisterWidget<K extends string = string> {
  readonly value: number;
  readonly figures: readonly { readonly key: K; readonly value: number }[];
}
