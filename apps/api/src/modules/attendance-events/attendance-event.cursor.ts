import { z } from 'zod';
import type { CursorList } from '../../platform/http/cursor/signed-cursor.js';

/** The event list: ids start with the device time, so the id of the last event is the position. */
export const EVENT_CURSOR: CursorList<{ readonly id: string }> = {
  name: 'attendance.events',
  sort: '-id',
  position: z.strictObject({ id: z.uuid() }),
};

/** The review queue: how long an entry has waited, and its id for two of one instant. */
export const QUEUE_CURSOR: CursorList<{ readonly receivedAt: string; readonly id: string }> = {
  name: 'attendance.reviewQueue',
  sort: 'receivedAt,id',
  position: z.strictObject({ receivedAt: z.iso.datetime(), id: z.uuid() }),
};
