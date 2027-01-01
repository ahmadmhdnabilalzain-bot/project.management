import { z } from 'zod';

/**
 * A gate's "I am here" (M10-7a, design 06 section 7.2). Without it a gate nobody passes reads as
 * silent, and the muster says it may miss people.
 *
 * Two rules keep it honest. It counts only when the device holds no unsent event: queued swipes
 * mean the server's picture is incomplete however alive the device is. And its signed timestamp
 * must be recent: a heartbeat is never buffered, so an old one is a captured request replayed, which
 * would make a dead gate look alive.
 */
export const heartbeatBodySchema = z.strictObject({
  sentAtDeviceTime: z.iso.datetime({ offset: true }),
  pendingEvents: z.int().min(0),
});

export const heartbeatResponseSchema = z.strictObject({
  serverTime: z.iso.datetime(),
  /** The highest sequence number held, so a device with a cleared store does not start again. */
  lastSeq: z.int().min(0),
  /** False when the device said it still holds events: it is not yet up to date. */
  upToDate: z.boolean(),
});

export type HeartbeatResponse = z.infer<typeof heartbeatResponseSchema>;

export const isFreshHeartbeat = (
  signedAtSeconds: number,
  receivedAt: Date,
  windowSeconds: number,
): boolean => Math.abs(receivedAt.getTime() / 1_000 - signedAtSeconds) <= windowSeconds;
