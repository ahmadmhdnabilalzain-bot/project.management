import { Body, Controller, HttpCode, Inject, Param, Query, Res } from '@nestjs/common';
import {
  listNotificationsQuerySchema,
  type ListNotificationsQuery,
  listNotificationsRoute,
  markAllReadRoute,
  markReadRoute,
  notificationIdSchema,
  type NotificationListResponse,
  type NotificationResponse,
  PROBLEM_CODES,
  readAllRequestSchema,
  type ReadAllRequest,
  type UnreadCountResponse,
  unreadCountRoute,
} from '@pm/contracts';
import type { FastifyReply } from 'fastify';
import { CurrentPrincipal } from '../../../../platform/authz/current-principal.decorator.js';
import type { RequestPrincipal } from '../../../../platform/authz/request-principal.js';
import { RequireOwnData } from '../../../../platform/authz/require-own-data.decorator.js';
import { DomainError } from '../../../../platform/errors/domain-error.js';
import { Route } from '../../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../../platform/http/zod-validation.pipe.js';
import { type FeedItem } from '../feed/present.js';
import { NotificationFeed } from '../feed/notification-feed.js';
import { decodeFeedCursor, encodeFeedCursor } from './feed-cursor.js';
import { nextLink } from '../../../../platform/http/next-link.js';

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
    @CurrentPrincipal() principal: RequestPrincipal,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query(new ZodValidationPipe(listNotificationsQuerySchema)) query: ListNotificationsQuery,
  ): Promise<NotificationListResponse> {
    const { limit, cursor, language } = query;
    const before = cursor === undefined ? undefined : decodeFeedCursor(cursor);
    const reader = await this.feed.viewerFor(principal);
    const viewer = language === undefined ? reader : { ...reader, locale: language };
    const page = await this.feed.list(viewer, {
      limit,
      ...(before === undefined ? {} : { before }),
    });
    const nextCursor = page.nextBefore === null ? null : encodeFeedCursor(page.nextBefore);
    if (nextCursor !== null) {
      const next = { limit, cursor: nextCursor, ...(language === undefined ? {} : { language }) };
      reply.header('link', nextLink(listNotificationsRoute.path, next));
    }
    return { data: page.items.map(toResponse), page: { limit, nextCursor } };
  }

  @Route(unreadCountRoute)
  @RequireOwnData('notification:view')
  async unreadCount(@CurrentPrincipal() principal: RequestPrincipal): Promise<UnreadCountResponse> {
    return this.feed.unreadCount(await this.feed.viewerFor(principal));
  }

  @Route(markReadRoute)
  @RequireOwnData('notification:view')
  @HttpCode(204)
  async markRead(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('notificationId', new ZodValidationPipe(notificationIdSchema)) id: string,
  ): Promise<void> {
    if (!(await this.feed.markRead(await this.feed.viewerFor(principal), id))) {
      throw new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');
    }
  }

  @Route(markAllReadRoute)
  @RequireOwnData('notification:view')
  @HttpCode(204)
  async markAllRead(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Body(new ZodValidationPipe(readAllRequestSchema)) body: ReadAllRequest,
  ): Promise<void> {
    // A screen left open across a change of company would hide the other company's notices.
    if (body.organisationId !== principal.orgId) {
      throw new DomainError(
        PROBLEM_CODES.conflict,
        409,
        'You now act for another company. Reload the page and try again.',
      );
    }
    await this.feed.markAllRead(await this.feed.viewerFor(principal), body.upToSeq);
  }
}
