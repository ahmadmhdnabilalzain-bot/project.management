import { Controller, Inject, Query, Res } from '@nestjs/common';
import {
  countWorkItemsRoute,
  listWorkItemsQuerySchema,
  listWorkItemsRoute,
  type ListWorkItemsQuery,
  type WorkItemCountsResponse,
  type WorkItemListResponse,
} from '@pm/contracts';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { CurrentPrincipal } from '../../../../platform/authz/current-principal.decorator.js';
import type { RequestPrincipal } from '../../../../platform/authz/request-principal.js';
import { RequireOwnData } from '../../../../platform/authz/require-own-data.decorator.js';
import { listScope } from '../../../../platform/http/cursor/instant-position.js';
import { type CursorList, CursorSigner } from '../../../../platform/http/cursor/signed-cursor.js';
import { nextLink } from '../../../../platform/http/next-link.js';
import { Route } from '../../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../../platform/http/zod-validation.pipe.js';
import { NotificationFeed } from '../feed/notification-feed.js';
import type { WorkItemPosition } from '../../workflow/index.js';
import { MyWork, type MyWorkFilters } from './my-work.service.js';

const WORK_ITEMS: CursorList<WorkItemPosition> = {
  name: 'me.work-items',
  sort: 'dueAt asc nulls last,id asc',
  position: z.strictObject({ dueAt: z.string().nullable(), id: z.uuid() }),
};

/**
 * The caller's own work. The person and the company always come from the principal. A cursor is
 * bound to both and to every filter, so one person's cursor is refused for another.
 */
@Controller()
export class MyWorkController {
  constructor(
    @Inject(MyWork) private readonly work: MyWork,
    // The language a person reads in is kept with the feed.
    @Inject(NotificationFeed) private readonly feed: NotificationFeed,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listWorkItemsRoute)
  @RequireOwnData('my_work:read')
  async list(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query(new ZodValidationPipe(listWorkItemsQuerySchema)) query: ListWorkItemsQuery,
  ): Promise<WorkItemListResponse> {
    const { limit, cursor, language, ...filters } = query;
    const scope = listScope(principal.tenantId, {
      ...filters,
      userId: principal.userId,
      organisationId: principal.orgId,
    });
    const after = cursor === undefined ? undefined : this.cursors.decode(WORK_ITEMS, scope, cursor);
    const viewer = await this.viewer(principal, language);
    const page = await this.work.list(viewer, filtersOf(query), { limit, after });
    const nextCursor =
      page.next === null ? null : this.cursors.encode(WORK_ITEMS, scope, page.next);
    if (nextCursor !== null) {
      reply.header('link', nextLink(listWorkItemsRoute.path, { ...query, cursor: nextCursor }));
    }
    return {
      data: page.items.map((item) => ({ ...item, since: item.since.toISOString() })),
      page: { limit, nextCursor },
    };
  }

  @Route(countWorkItemsRoute)
  @RequireOwnData('my_work:read')
  async counts(@CurrentPrincipal() principal: RequestPrincipal): Promise<WorkItemCountsResponse> {
    return this.work.counts(await this.viewer(principal));
  }

  private async viewer(principal: RequestPrincipal, language?: 'en' | 'ar') {
    const stored = await this.feed.viewerFor(principal);
    return language === undefined ? stored : { ...stored, locale: language };
  }
}

const filtersOf = (query: ListWorkItemsQuery): MyWorkFilters => ({
  project: query['filter[project]'],
  recordType: query['filter[recordType]'],
  overdueOnly: query['filter[overdue]'] === 'true',
  dueBy: query['filter[dueAt.lte]'],
});
