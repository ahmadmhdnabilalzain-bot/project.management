import { Body, Controller, HttpCode, Inject, Param, Query, Req, Res } from '@nestjs/common';
import { PROBLEM_CODES } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  getRequestPrincipal,
  type RequestPrincipal,
} from '../../../../platform/authz/request-principal.js';
import { RequireOwnData } from '../../../../platform/authz/require-own-data.decorator.js';
import { DomainError } from '../../../../platform/errors/domain-error.js';
import { Route } from '../../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../../platform/http/zod-validation.pipe.js';
import { type FeedItem } from '../feed/present.js';
import { NotificationFeed } from '../feed/notification-feed.js';
import { decodeFeedCursor, encodeFeedCursor } from './feed-cursor.js';
import {
  listNotificationsQuerySchema,
  type ListNotificationsQuery,
  listNotificationsRoute,
  markAllReadRoute,
  markReadRoute,
  notificationIdSchema,
  type NotificationListResponse,
  type NotificationResponse,
  readAllRequestSchema,
  type ReadAllRequest,
  type UnreadCountResponse,
  unreadCountRoute,
} from './notification.contract.js';

function principalOf(request: FastifyRequest): RequestPrincipal {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return principal;
}

const toResponse = (item: FeedItem): NotificationResponse => ({
  ...item,
  reasons: [...item.reasons],
  createdAt: item.createdAt.toISOString(),
  readAt: item.readAt?.toISOString() ?? null,
});

/**
 * The caller's own feed. The reader always comes from the principal; no route takes a person
 * from the request. Marking as read twice changes nothing, so no `Idempotency-Key` is asked for.
 */
@Controller()
export class NotificationController {
  constructor(@Inject(NotificationFeed) private readonly feed: NotificationFeed) {}

  @Route(listNotificationsRoute)
  @RequireOwnData('notification:view')
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query(new ZodValidationPipe(listNotificationsQuerySchema)) query: ListNotificationsQuery,
  ): Promise<NotificationListResponse> {
    const { limit, cursor } = query;
    const before = cursor === undefined ? undefined : decodeFeedCursor(cursor);
    const viewer = await this.feed.viewerFor(principalOf(request));
    const page = await this.feed.list(viewer, {
      limit,
      ...(before === undefined ? {} : { before }),
    });
    const nextCursor = page.nextBefore === null ? null : encodeFeedCursor(page.nextBefore);
    if (nextCursor !== null) {
      const path = request.url.split('?')[0] ?? '';
      reply.header('link', `<${path}?limit=${String(limit)}&cursor=${nextCursor}>; rel="next"`);
    }
    return { data: page.items.map(toResponse), page: { limit, nextCursor } };
  }

  @Route(unreadCountRoute)
  @RequireOwnData('notification:view')
  async unreadCount(@Req() request: FastifyRequest): Promise<UnreadCountResponse> {
    return this.feed.unreadCount(await this.feed.viewerFor(principalOf(request)));
  }

  @Route(markReadRoute)
  @RequireOwnData('notification:view')
  @HttpCode(204)
  async markRead(
    @Req() request: FastifyRequest,
    @Param('notificationId', new ZodValidationPipe(notificationIdSchema)) id: string,
  ): Promise<void> {
    if (!(await this.feed.markRead(await this.feed.viewerFor(principalOf(request)), id))) {
      throw new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');
    }
  }

  @Route(markAllReadRoute)
  @RequireOwnData('notification:view')
  @HttpCode(204)
  async markAllRead(
    @Req() request: FastifyRequest,
    @Body(new ZodValidationPipe(readAllRequestSchema)) body: ReadAllRequest,
  ): Promise<void> {
    await this.feed.markAllRead(await this.feed.viewerFor(principalOf(request)), body.upToSeq);
  }
}
