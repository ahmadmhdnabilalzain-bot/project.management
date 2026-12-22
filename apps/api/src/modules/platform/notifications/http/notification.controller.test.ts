import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { Principal } from '@pm/policy';
import { getLoggerToken, type PinoLogger } from 'nestjs-pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../../../test/support/create-stub.js';
import { ACTIVE_MEMBERSHIP } from '../../../../platform/authz/active-membership.js';
import { switchesWithOff } from '../../../../../test/support/module-switches.js';
import { MODULE_SWITCHES } from '../../../../platform/modules/module-switches.token.js';
import { PolicyGuard } from '../../../../platform/authz/policy.guard.js';
import type { PrincipalRequest } from '../../../../platform/authz/request-principal.js';
import { ProblemDetailsFilter } from '../../../../platform/http/problem-details.filter.js';
import { type FeedPage, NotificationFeed } from '../feed/notification-feed.js';
import { NotificationController } from './notification.controller.js';

const ID = '0b8f6f3e-7a43-4c57-9f0a-2a3d0f1c9a11';
const ORG = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER_ORG = '9b2e6a52-1f43-4b0e-9a7e-3c2d5f8a1b44';
const member: Principal = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  orgId: ORG,
  partyType: 'consultant',
  assignments: [],
};
const viewer = { tenantId: 'tenant-1', userId: 'user-1', organisationId: ORG, locale: 'ar' };
const item = {
  id: ID,
  seq: 7,
  typeKey: 'workflow.step_assigned',
  class: 'assignment',
  urgency: 'normal',
  title: 'A step is waiting for you',
  record: {
    type: 'submittal',
    id: ID,
    typeLabel: 'Submittal',
    reference: 'SUB-1',
    projectName: 'Tower',
    title: 'Facade sample',
    status: 'In review',
    dueDate: null,
    deepLink: '/projects/p/submittals/s',
  },
  reasons: ['assignee'],
  createdAt: new Date('2026-12-22T08:00:00Z'),
  readAt: null,
};

const feed = {
  viewerFor: vi.fn(() => Promise.resolve(viewer)),
  list: vi.fn((): Promise<FeedPage> => Promise.resolve({ items: [item], nextBefore: 7 })),
  unreadCount: vi.fn(() => Promise.resolve({ count: 99, capped: true })),
  markRead: vi.fn(() => Promise.resolve(true)),
  markAllRead: vi.fn(() => Promise.resolve()),
};
const logs = { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() };

let app: NestFastifyApplication | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
  vi.clearAllMocks();
});

async function server() {
  const moduleRef = await Test.createTestingModule({
    controllers: [NotificationController],
    providers: [
      PolicyGuard,
      { provide: NotificationFeed, useValue: feed },
      { provide: MODULE_SWITCHES, useValue: switchesWithOff() },
      { provide: ACTIVE_MEMBERSHIP, useValue: { isActive: () => Promise.resolve(true) } },
    ],
  })
    .useMocker((token) => (token === getLoggerToken(PolicyGuard.name) ? logs : undefined))
    .compile();
  const started = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  started.useGlobalFilters(new ProblemDetailsFilter(createStub<PinoLogger>(logs)));
  started.useGlobalGuards(moduleRef.get(PolicyGuard));
  started
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      const target: PrincipalRequest = request;
      target.principal = member;
      done();
    });
  await started.init();
  await started.getHttpAdapter().getInstance().ready();
  app = started;
  return started;
}

const BASE = '/v1/me/notifications';

describe('notification routes', () => {
  it('lists the caller’s own feed in the standard envelope with an opaque cursor', async () => {
    const response = await (await server()).inject({ method: 'GET', url: BASE });
    expect(response.statusCode).toBe(200);
    const body = response.json<{ data: unknown[]; page: { limit: number; nextCursor: string } }>();
    expect(body.data).toEqual([{ ...item, createdAt: '2026-12-22T08:00:00.000Z' }]);
    expect(body.page.limit).toBe(50);
    expect(body.page.nextCursor).not.toBe('7');
    expect(response.headers.link).toBe(
      `</api${BASE}?limit=50&cursor=${body.page.nextCursor}>; rel="next"`,
    );
    expect(feed.viewerFor).toHaveBeenCalledWith(member);
    expect(feed.list).toHaveBeenCalledWith(viewer, { limit: 50 });
  });

  it('continues from the cursor it issued, and ends with a null cursor', async () => {
    const api = await server();
    const first = await api.inject({ method: 'GET', url: `${BASE}?limit=1` });
    const { nextCursor } = first.json<{ page: { nextCursor: string } }>().page;
    feed.list.mockResolvedValueOnce({ items: [], nextBefore: null });
    const last = await api.inject({ method: 'GET', url: `${BASE}?limit=1&cursor=${nextCursor}` });
    expect(feed.list).toHaveBeenLastCalledWith(viewer, { limit: 1, before: 7 });
    expect(last.json()).toEqual({ data: [], page: { limit: 1, nextCursor: null } });
    expect(last.headers.link).toBeUndefined();
  });

  it.each([
    'limit=101',
    'limit=0',
    'cursor=garbage',
    'cursor=%00%ff',
    ...['v1:-1', 'v1:1.5', 'v1:1e30', 'v1:99999999999999999999', 'v2:7', '7', "v1:7' or 1=1"].map(
      (text) => `cursor=${Buffer.from(text).toString('base64url')}`,
    ),
    'userId=someone-else',
  ])('refuses %s with 400 and reads nothing', async (query) => {
    const response = await (await server()).inject({ method: 'GET', url: `${BASE}?${query}` });
    expect(response.statusCode).toBe(400);
    expect(feed.list).not.toHaveBeenCalled();
  });

  it('gives the capped unread count', async () => {
    const response = await (await server()).inject({ method: 'GET', url: `${BASE}/unread-count` });
    expect(response.json()).toEqual({ count: 99, capped: true });
    expect(feed.unreadCount).toHaveBeenCalledWith(viewer);
  });

  it('marks one as read with 204', async () => {
    const response = await (await server()).inject({ method: 'POST', url: `${BASE}/${ID}/read` });
    expect(response.statusCode).toBe(204);
    expect(feed.markRead).toHaveBeenCalledWith(viewer, ID);
  });

  it('answers 404 for a notification that is unknown, hidden or someone else’s', async () => {
    feed.markRead.mockResolvedValueOnce(false);
    const response = await (await server()).inject({ method: 'POST', url: `${BASE}/${ID}/read` });
    expect(response.statusCode).toBe(404);
  });

  it('marks everything shown as read with 204', async () => {
    const response = await (
      await server()
    ).inject({
      method: 'POST',
      url: `${BASE}/read-all`,
      payload: { upToSeq: 7, organisationId: ORG },
    });
    expect(response.statusCode).toBe(204);
    expect(feed.markAllRead).toHaveBeenCalledWith(viewer, 7);
  });

  it('answers 409 to a screen made for another company, and marks nothing', async () => {
    const response = await (
      await server()
    ).inject({
      method: 'POST',
      url: `${BASE}/read-all`,
      payload: { upToSeq: 7, organisationId: OTHER_ORG },
    });
    expect(response.statusCode).toBe(409);
    expect(feed.markAllRead).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { upToSeq: 7 },
    { upToSeq: -1, organisationId: ORG },
    { upToSeq: 7, organisationId: ORG, userId: 'x' },
  ])('refuses the read-all body %o', async (payload) => {
    const response = await (
      await server()
    ).inject({ method: 'POST', url: `${BASE}/read-all`, payload });
    expect(response.statusCode).toBe(400);
    expect(feed.markAllRead).not.toHaveBeenCalled();
  });
});
