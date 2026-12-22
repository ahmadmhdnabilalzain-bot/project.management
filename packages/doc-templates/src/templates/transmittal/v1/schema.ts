import { z } from 'zod';
import { calendarDate, line, paragraph, token } from '../../../core/fields.js';

export const TRANSMITTAL_PURPOSES = [
  'for_approval',
  'for_review',
  'for_construction',
  'for_information',
  'as_requested',
] as const;

/** The review codes of module 02 §5.3. The sheet prints their meanings, so no other is taken. */
export const REVIEW_CODES = ['A', 'B', 'C', 'D'] as const;

export const DELIVERY_METHODS = ['platform', 'email', 'courier', 'hand'] as const;

/** Bounds the page count: 500 rows are about 30 pages. */
export const MAX_ITEMS = 500;

const party = z.strictObject({
  organisation: line(160),
  contactName: line(120).optional(),
  addressLines: z.array(line(120)).max(4).default([]),
});

const item = z.strictObject({
  documentNumber: token(60),
  title: line(240),
  revision: token(12),
  statusCode: z.enum(REVIEW_CODES).optional(),
  copies: z.int().min(1).max(999),
});

/** A transmittal carries no money: the strict object refuses any extra field (ADR-0017 D7). */
export const transmittalSchema = z
  .strictObject({
    transmittalNumber: token(40),
    issueDate: calendarDate,
    responseRequiredBy: calendarDate.optional(),
    project: z.strictObject({
      name: line(160),
      code: token(32),
      contractReference: token(60).optional(),
    }),
    from: party,
    to: party,
    copyTo: z.array(line(160)).max(10).default([]),
    subject: line(200),
    method: z.enum(DELIVERY_METHODS),
    purposes: z.array(z.enum(TRANSMITTAL_PURPOSES)).min(1),
    items: z.array(item).min(1).max(MAX_ITEMS),
    remarks: paragraph(2000).optional(),
    issuedBy: z.strictObject({ name: line(120), position: line(120) }),
  })
  .refine(
    (data) => data.responseRequiredBy === undefined || data.responseRequiredBy >= data.issueDate,
    { path: ['responseRequiredBy'], error: 'The response date is before the issue date' },
  );

export type TransmittalData = z.input<typeof transmittalSchema>;
export type TransmittalModel = z.output<typeof transmittalSchema>;
