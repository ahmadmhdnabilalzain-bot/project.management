/**
 * Version 2 of the transmittal sheet: version 1 with the purpose "for record" and with further
 * companies the sheet is addressed to, beside the one named under "To".
 */
import { z } from 'zod';
import { line } from '../../../core/fields.js';
import { TRANSMITTAL_PURPOSES as V1_PURPOSES, transmittalSchema } from '../v1/schema.js';

export const TRANSMITTAL_PURPOSES = [...V1_PURPOSES, 'for_record'] as const;

export const MAX_ADDRESSEES = 100;

const names = z.array(line(160)).max(MAX_ADDRESSEES).default([]);

/** Spreading the shape drops version 1's checks on the whole, so they are stated again. */
export const transmittalSchemaV2 = z
  .strictObject({
    ...transmittalSchema.shape,
    alsoTo: names,
    copyTo: names,
    purposes: z.array(z.enum(TRANSMITTAL_PURPOSES)).min(1),
  })
  .superRefine(({ items }, context) => {
    items.forEach(({ statusCode }, i) => {
      if (statusCode === undefined) return;
      context.addIssue({
        code: 'custom',
        path: ['items', i, 'statusCode'],
        message: 'Version 2 prints no review codes',
      });
    });
  })
  .refine(
    (data) => data.responseRequiredBy === undefined || data.responseRequiredBy >= data.issueDate,
    { path: ['responseRequiredBy'], error: 'The response date is before the issue date' },
  );

export type TransmittalDataV2 = z.input<typeof transmittalSchemaV2>;
export type TransmittalModelV2 = z.output<typeof transmittalSchemaV2>;
