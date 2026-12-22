import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';

/** The position in a list ordered by start time, then id. Opaque to clients. */
export interface MeetingPosition {
  readonly scheduledAt: Date;
  readonly id: string;
}

const SHAPE = /^v1:(\d{1,15}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export const encodeMeetingCursor = ({ scheduledAt, id }: MeetingPosition): string =>
  Buffer.from(`v1:${scheduledAt.getTime()}:${id}`).toString('base64url');

/** Not signed: every row is already limited to the caller, so a forged cursor only skips rows. */
export function decodeMeetingCursor(cursor: string | undefined): MeetingPosition | undefined {
  if (cursor === undefined) return undefined;
  const match = SHAPE.exec(Buffer.from(cursor, 'base64url').toString('utf8'));
  const scheduledAt = new Date(Number(match?.[1]));
  if (match?.[2] === undefined || Number.isNaN(scheduledAt.getTime())) {
    throw new RequestValidationError([
      { path: 'query.cursor', message: 'must be a cursor from a previous page' },
    ]);
  }
  return { scheduledAt, id: match[2] };
}

/** One page of rows read with `limit + 1`, and where the next one starts. */
export function pageOf<T>(
  rows: readonly T[],
  limit: number,
  positionOf: (row: T) => MeetingPosition,
): { readonly items: readonly T[]; readonly nextCursor: string | null } {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  const more = rows.length > limit && last !== undefined;
  return { items, nextCursor: more ? encodeMeetingCursor(positionOf(last)) : null };
}
