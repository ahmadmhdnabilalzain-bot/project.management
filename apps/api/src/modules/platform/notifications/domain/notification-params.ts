import { z } from 'zod';

/**
 * The only kinds of value a notification may store (ADR-0015 D1: references only). The list is
 * closed: free text, names and amounts have no kind, so no type can declare them.
 */
export const NOTIFICATION_PARAM_KINDS = {
  /** The id of a record. */
  record_ref: z.uuid(),
  /** A key from a catalogue the client translates, such as a workflow step key. */
  catalogue_key: z.string().regex(/^[a-z][A-Za-z0-9._]{0,39}$/),
  /** A calendar date, without a time. */
  date: z.iso.date(),
  /** A count of things, too small to be a sum of money. */
  small_count: z.int().min(0).max(999),
} as const;

export type NotificationParamKind = keyof typeof NOTIFICATION_PARAM_KINDS;

/** The params of a type: each name with its kind. */
export type NotificationParams = Readonly<Record<string, NotificationParamKind>>;
