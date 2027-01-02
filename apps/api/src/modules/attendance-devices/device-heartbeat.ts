import { z } from 'zod';

/**
 * A gate's "I am here" (M10-7a, design 06 section 7.2). Without it a gate nobody passes reads as
 * silent, and the muster says it may miss people.
 *
 * Two rules keep it honest. It counts only when the device holds no unsent event: queued swipes
 * mean the server's picture is incomplete however alive the device is. And its signed timestamp
 * must be recent: a heartbeat is never buffered, so an old one is a captured request replayed, which
 * would make a dead gate look alive. One sent again is answered from memory.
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

/**
 * How far from the server's clock a heartbeat may be signed. Not the configurable skew limit: the
 * replay memory (ten minutes) has to stay longer than twice this.
 */
export const HEARTBEAT_FRESHNESS_SECONDS = 300;

export const isFreshHeartbeat = (signedAtSeconds: number, receivedAt: Date): boolean =>
  Math.abs(receivedAt.getTime() / 1_000 - signedAtSeconds) <= HEARTBEAT_FRESHNESS_SECONDS;

/**
 * The moment the gate is known to have been up to date: never later than it says it signed, so a
 * captured heartbeat sent again moves nothing, on this process or another.
 */
export const heardAt = (signedAtSeconds: number, receivedAt: Date): Date =>
  new Date(Math.min(signedAtSeconds * 1_000, receivedAt.getTime()));
