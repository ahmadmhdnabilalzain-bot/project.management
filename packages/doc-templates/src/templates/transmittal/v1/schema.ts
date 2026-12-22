import { z } from 'zod';
import { calendarDate, line, paragraph, token } from '../../../core/fields.js';

export const TRANSMITTAL_PURPOSES = [
  'for_approval',
  'for_review',
  'for_construction',
  'for_information',
  'as_requested',
] as const;

/** The fixed meanings of a review code (module 02 §5.3). A project chooses letter and label. */
export const REVIEW_CODES = [
  'approved',
  'approved_with_comments',
  'revise_and_resubmit',
  'rejected',
] as const;

export const DEFAULT_REVIEW_LETTERS: Readonly<Record<(typeof REVIEW_CODES)[number], string>> = {
  approved: 'A',
  approved_with_comments: 'B',
  revise_and_resubmit: 'C',
  rejected: 'D',
};

const reviewCode = z.strictObject({
  letter: z.string().regex(/^[A-Z0-9]{1,3}$/, 'One to three capital letters or digits'),
  label: line(60),
});

const reviewCodes = z
  .strictObject({
    approved: reviewCode,
    approved_with_comments: reviewCode,
    revise_and_resubmit: reviewCode,
    rejected: reviewCode,
  })
  .refine(
    (codes) => new Set(Object.values(codes).map(({ letter }) => letter)).size === 4,
    'Each code needs its own letter',
  );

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
  statusCode: token(3).optional(),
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
    /** The project's own letters and labels, in the document's language. */
    reviewCodes: reviewCodes.optional(),
    remarks: paragraph(2000).optional(),
    issuedBy: z.strictObject({ name: line(120), position: line(120) }),
  })
  // The sheet never prints a code that its legend does not explain.
  .superRefine(({ items, reviewCodes: own }, context) => {
    const letters = new Set(
      own ? Object.values(own).map(({ letter }) => letter) : Object.values(DEFAULT_REVIEW_LETTERS),
    );
    items.forEach(({ statusCode }, i) => {
      if (statusCode === undefined || letters.has(statusCode)) return;
      context.addIssue({
        code: 'custom',
        path: ['items', i, 'statusCode'],
        message: 'Not a review code of this project',
      });
    });
  })
  .refine(
    (data) => data.responseRequiredBy === undefined || data.responseRequiredBy >= data.issueDate,
    { path: ['responseRequiredBy'], error: 'The response date is before the issue date' },
  );

export type TransmittalData = z.input<typeof transmittalSchema>;
export type TransmittalModel = z.output<typeof transmittalSchema>;
