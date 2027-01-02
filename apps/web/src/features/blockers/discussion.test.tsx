/**
 * The two threads of a blocker on its page: which one is open, what is written where, and that the
 * panel is not there for whoever has no chat, or where chat is switched off.
 */
import {
  type ChatThread,
  type ChatThreadMessage,
  chatThreadMessageSchema,
  chatThreadSchema,
  listChatThreadMessagesRoute,
  listChatThreadsRoute,
  markChatThreadReadRoute,
  postChatThreadMessageRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient, CallOptions } from '../../api/client';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { blocker, fakeBlockers } from '../../test/fake-blockers';
import { renderApp } from '../../test/render-app';

const PERMISSIONS = ['blocker:view', 'chat_dm:view', 'chat_message:create'];
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_UNPROCESSABLE = 422;
/** The width of the number at the end of a message's id. */
const ID_DIGITS = 3;

const message = (seq: number, body: string): ChatThreadMessage => ({
  id: `0190c7a1-0000-7000-8000-00000000d${String(seq).padStart(ID_DIGITS, '0')}`,
  seq,
  changeNo: seq,
  senderUserId: '0190c7a1-0000-7000-8000-00000000e001',
  senderName: 'Sara Haddad',
  organisationName: 'Gulf Design',
  organisationNameAr: null,
  clientMsgId: '0190c7a1-0000-7000-8000-00000000f001',
  body,
  createdAt: '2026-12-20T08:00:00.000Z',
  clientCreatedAt: null,
});

const thread = (scope: ChatThread['scope'], changes: Partial<ChatThread> = {}): ChatThread => ({
  scope,
  lastSeq: 0,
  lastMessageAt: null,
  lastReadSeq: 0,
  unread: 0,
  unreadCapped: false,
  lastChangeNo: 0,
  ...changes,
});

interface Server {
  readonly shared?: readonly ChatThreadMessage[];
  readonly internal?: readonly ChatThreadMessage[];
  readonly refusePost?: boolean;
  readonly records?: ReturnType<typeof blocker>[];
}

function fakeServer({ shared = [], internal = [], refusePost = false, records }: Server = {}) {
  const held = { shared: [...shared], internal: [...internal] };
  const blockers = fakeBlockers(records ? { records } : {});
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const ok = (data: unknown, status = HTTP_OK) => Promise.resolve({ status, data });
    const scope = options.params?.['scope'] as ChatThread['scope'];
    const summary = (of: ChatThread['scope']) =>
      thread(of, { lastSeq: held[of].length, unread: held[of].length });
    const { operationId } = route;
    if (operationId === listChatThreadsRoute.operationId) {
      return ok({ items: [summary('shared'), summary('internal')] });
    }
    if (operationId === listChatThreadMessagesRoute.operationId) {
      return ok({ items: options.query?.['changedAfter'] ? [] : held[scope], more: false });
    }
    if (operationId === markChatThreadReadRoute.operationId) return ok(thread(scope));
    if (operationId === postChatThreadMessageRoute.operationId) {
      if (refusePost) {
        return Promise.reject(refusal(HTTP_UNPROCESSABLE, 'MONEY_IN_TEXT', operationId));
      }
      const { body } = options.body as { body: string };
      const written = message(held[scope].length + 1, body);
      held[scope].push(written);
      return ok(written, HTTP_CREATED);
    }
    return blockers.client.call(route, options);
  });
  return { client: { call } as unknown as ApiClient, call };
}

async function open(
  server: Server = {},
  {
    permissions = PERMISSIONS,
    disabledModules = [],
    language = 'en',
    record = blocker(),
  }: {
    readonly permissions?: readonly string[];
    readonly disabledModules?: readonly string[];
    readonly language?: 'en' | 'ar';
    readonly record?: { readonly id: string };
  } = {},
) {
  const fake = fakeServer(server);
  const app = await renderApp({
    path: `/projects/${TEST_PROJECT.projectId}/blockers/${record.id}`,
    permissions,
    language,
    disabledModules,
    apiClient: fake.client,
  });
  await screen.findByRole('heading', { level: 1 });
  const sent = (route: RouteContract) =>
    fake.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

const panel = () => screen.findByRole('region', { name: 'Discussion' });

describe('the fake threads', () => {
  it('answer as the contracts say', () => {
    expect(() => chatThreadMessageSchema.parse(message(1, 'a'))).not.toThrow();
    expect(() => chatThreadSchema.parse(thread('shared'))).not.toThrow();
  });
});

describe('the discussion of a blocker', () => {
  it('opens on the shared thread, with who wrote and for which company', async () => {
    const { sent } = await open({ shared: [message(1, 'Drawing follows tomorrow.')] });

    const card = within(await panel());
    expect(await card.findByText('Drawing follows tomorrow.')).toBeVisible();
    expect(card.getByText('Sara Haddad')).toBeVisible();
    expect(card.getByText('Gulf Design')).toBeVisible();
    await waitFor(() => {
      expect(sent(markChatThreadReadRoute)).toMatchObject([
        { params: { scope: 'shared' }, body: { lastReadSeq: 1 } },
      ]);
    });
  });

  it('says who reads each thread, and counts what is new in the other', async () => {
    await open({ internal: [message(1, 'Claim the delay.')] });
    const card = within(await panel());

    expect(
      card.getByText('Everyone who can see this record reads this. Amounts are not accepted.'),
    ).toBeVisible();
    const own = await card.findByRole('button', { name: 'Your company only 1 unread message' });
    expect(card.queryByText('Claim the delay.')).not.toBeInTheDocument();

    await userEvent.click(own);

    expect(await card.findByText('Claim the delay.')).toBeVisible();
    expect(card.getByText('Only your company reads this.')).toBeVisible();
  });

  it('writes in the thread that is open', async () => {
    const { sent } = await open();
    const card = within(await panel());
    await userEvent.click(card.getByRole('button', { name: 'Your company only' }));

    await userEvent.type(card.getByRole('textbox', { name: 'Message' }), 'Ours only{Enter}');

    expect(await card.findByText('Ours only')).toBeVisible();
    expect(sent(postChatThreadMessageRoute)).toMatchObject([
      { params: { recordType: 'blocker', scope: 'internal' }, body: { body: 'Ours only' } },
    ]);
  });

  it('keeps a refused message, with the reason, to be tried again or thrown away', async () => {
    await open({ refusePost: true });
    const card = within(await panel());

    await userEvent.type(card.getByRole('textbox', { name: 'Message' }), 'AED 500{Enter}');

    expect(await card.findByText('Not sent.')).toBeVisible();
    expect(card.getByText('AED 500')).toBeVisible();
    await userEvent.click(card.getByRole('button', { name: 'Discard' }));
    expect(card.queryByText('AED 500')).not.toBeInTheDocument();
  });

  it('keeps the draft and the refused message of a thread while the other is open', async () => {
    await open({ refusePost: true });
    const card = within(await panel());
    const box = () => card.getByRole('textbox', { name: 'Message' });
    await userEvent.type(box(), 'AED 500{Enter}');
    await card.findByText('Not sent.');
    await userEvent.type(box(), 'half a thought');

    await userEvent.click(card.getByRole('button', { name: 'Your company only' }));
    expect(box()).toHaveValue('');
    expect(card.queryByText('AED 500')).not.toBeInTheDocument();
    await userEvent.click(card.getByRole('button', { name: 'Everyone' }));

    expect(box()).toHaveValue('half a thought');
    expect(card.getByText('AED 500')).toBeVisible();
  });

  it('does not carry unsent text from one blocker to the box of another', async () => {
    // Their own records: what is unsent is kept while the app runs, across the tests of this file.
    const first = blocker({ id: '0190c7a1-0000-7000-8000-00000000b101' });
    const other = blocker({ id: '0190c7a1-0000-7000-8000-00000000b102', ref: 'MT1-BLK-0002' });
    const { router } = await open({ records: [first, other] }, { record: first });
    const box = async () => within(await panel()).findByRole('textbox', { name: 'Message' });
    const go = async (to: { id: string; ref: string }) => {
      await router.navigate({
        to: '/projects/$projectId/blockers/$blockerId',
        params: { projectId: TEST_PROJECT.projectId, blockerId: to.id },
      });
      await screen.findAllByText(to.ref, { exact: false });
    };
    // Both pages are read once, so that going between them builds nothing anew.
    await box();
    await go(other);
    await box();
    await go(first);

    await userEvent.type(await box(), 'For the first blocker only');
    await go(other);

    expect(await box()).toHaveValue('');
    await go(first);
    expect(await box()).toHaveValue('For the first blocker only');
  });

  it('shows no count on the open thread, and marks nothing read where nothing is unread', async () => {
    const quiet = blocker({ id: '0190c7a1-0000-7000-8000-00000000b103' });
    const { sent } = await open({ records: [quiet] }, { record: quiet });
    const card = within(await panel());

    expect(await card.findByRole('button', { name: 'Everyone' })).toBeVisible();
    await vi.waitFor(() => {
      card.getByText('No messages yet.', { exact: false });
    });
    expect(card.queryByText(/unread message/)).not.toBeInTheDocument();
    expect(sent(markChatThreadReadRoute)).toEqual([]);
  });

  it('has no box for whoever may not write', async () => {
    await open({}, { permissions: ['blocker:view', 'chat_dm:view'] });
    const card = within(await panel());

    expect(card.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it.each([
    ['without the permission of chat', { permissions: ['blocker:view'] }],
    ['where chat is switched off', { disabledModules: ['chat'] }],
  ])('is not there %s', async (_, options) => {
    const { sent } = await open({}, options);

    expect(screen.queryByRole('region', { name: 'Discussion' })).not.toBeInTheDocument();
    expect(sent(listChatThreadsRoute)).toEqual([]);
  });

  it('speaks Arabic', async () => {
    await open({}, { language: 'ar' });

    expect(await screen.findByRole('region', { name: 'المناقشة' })).toBeVisible();
  });
});
