import { z } from 'zod';

/**
 * The only values a notification may store (ADR-0015 D1: references only). A param is one of
 * these kinds, or a `z.enum` naming the closed set of catalogue keys it can take. An open string
 * could carry a name or an amount, so there is no kind for one.
 */
export const NOTIFICATION_PARAM_KINDS = {
  /** The id of a record. */
  record_ref: z.uuid(),
  /** A calendar date, without a time. */
  date: z.iso.date(),
  /** A count of things, too small to be a sum of money. */
  small_count: z.int().min(0).max(999),
} as const;

export type NotificationParamKind = keyof typeof NOTIFICATION_PARAM_KINDS;

/** What a key of a closed set may look like: a code the client translates, not prose. */
export const CATALOGUE_KEY_PATTERN = /^[a-z][A-Za-z0-9._]{0,39}$/;

export type NotificationParam = NotificationParamKind | z.ZodEnum;

/** The params of a type: each name with its kind or its closed set of keys. */
export type NotificationParams = Readonly<Record<string, NotificationParam>>;
