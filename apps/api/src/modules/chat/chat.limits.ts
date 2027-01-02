/**
 * Send limits (ADR-0020 D10), counted in the database so that every replica shares them and they
 * hold where there is no session store. Fixed windows. A refused request rolls back, so it costs
 * the caller nothing more.
 */
import { sql } from 'drizzle-orm';
import { chatRateWindows } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { ChatRateLimitedError } from './chat.errors.js';
import type { ChatViewer } from './chat.model.js';

export interface ChatLimit {
  readonly bucket: string;
  readonly limit: number;
  readonly windowSeconds: number;
}

const t = chatRateWindows;
const MINUTE = 60;
const HOUR = 3600;
const DAY = 86_400;

/** 30 a minute with bursts of 10, 600 an hour, 120 a conversation and 600 a project a minute. */
export const sendLimits = (userId: string, conversationId: string): readonly ChatLimit[] => [
  { bucket: `user:${userId}:burst`, limit: 10, windowSeconds: 20 },
  { bucket: `user:${userId}:hour`, limit: 600, windowSeconds: HOUR },
  { bucket: `conversation:${conversationId}`, limit: 120, windowSeconds: MINUTE },
  // Last: every sender of the project waits on this row until its transaction ends.
  { bucket: 'project', limit: 600, windowSeconds: MINUTE },
];

export const newDirectMessageLimits = (userId: string): readonly ChatLimit[] => [
  { bucket: `dm:${userId}:hour`, limit: 5, windowSeconds: HOUR },
  { bucket: `dm:${userId}:day`, limit: 20, windowSeconds: DAY },
];

/** Opening channels, counted apart from direct messages: a project is set up in one sitting. */
export const newChannelLimits = (userId: string): readonly ChatLimit[] => [
  { bucket: `channel:${userId}:hour`, limit: 10, windowSeconds: HOUR },
  { bucket: `channel:${userId}:day`, limit: 30, windowSeconds: DAY },
];

export async function takeFromLimits(
  tx: TenantTransaction,
  { tenantId, projectId }: ChatViewer,
  limits: readonly ChatLimit[],
  now: Date,
): Promise<void> {
  const seconds = Math.floor(now.getTime() / 1000);
  for (const { bucket, limit, windowSeconds } of limits) {
    const windowStart = seconds - (seconds % windowSeconds);
    const [row] = await tx
      .insert(t)
      .values({ tenantId, projectId, bucket, windowStart, hits: 1 })
      .onConflictDoUpdate({
        target: [t.tenantId, t.projectId, t.bucket],
        set: {
          windowStart,
          hits: sql`case when ${t.windowStart} = ${windowStart} then ${t.hits} + 1 else 1 end`,
        },
      })
      .returning({ hits: t.hits });
    if ((row?.hits ?? limit + 1) > limit) {
      throw new ChatRateLimitedError(Math.max(1, windowStart + windowSeconds - seconds));
    }
  }
}
