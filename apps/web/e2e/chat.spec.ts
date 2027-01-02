import { expect, test, type Page } from '@playwright/test';
import type { ChatConversation, ChatMember, ChatMessage } from '@pm/contracts';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// The chat screens over a fake API with synthetic people. With SCREENSHOT_DIR set, the same run
// also writes the pictures used in the pull request.

const SHOTS = process.env['SCREENSHOT_DIR'];
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const WIDTHS = [390, 834, 1440] as const;
// The signed-in person of the fake session.
const ME = '0190c7a1-0000-7000-8000-000000000003';

const person = (tail: string, name: string, company: string, companyAr: string | null = null) => ({
  userId: id(tail),
  name,
  organisationName: company,
  organisationNameAr: companyAr,
  partyType: 'lead_consultant',
});
const YUSUF = person('0a002', 'Yusuf Amin', 'Harbour Consult', 'هاربر للاستشارات');
const LINA = person('0a004', 'Lina Farouk', 'Gulf Build');

const conversation = (changes: Partial<ChatConversation>): ChatConversation => ({
  id: id('0c001'),
  kind: 'dm',
  title: null,
  counterpart: YUSUF,
  readOnly: false,
  lastSeq: 3,
  lastMessageAt: '2026-12-23T05:30:00.000Z',
  lastReadSeq: 1,
  unread: 2,
  unreadCapped: false,
  lastChangeNo: 3,
  hidden: [],
  ...changes,
});
const DIRECT = conversation({});
const CHANNEL = conversation({
  id: id('0c002'),
  kind: 'channel',
  title: 'Level 7 corridor',
  counterpart: null,
  unread: 0,
  lastReadSeq: 3,
  hidden: [{ beforeSeq: 1, from: null, to: '2026-12-21T06:00:00.000Z' }],
});

const message = (seq: number, changes: Partial<ChatMessage> = {}): ChatMessage => ({
  id: id(`0d00${String(seq)}`),
  conversationId: DIRECT.id,
  seq,
  changeNo: seq,
  senderUserId: YUSUF.userId,
  senderName: YUSUF.name,
  clientMsgId: id(`0e00${String(seq)}`),
  body: 'The duct on level 7 runs below the ceiling level. Can you check grid B-3?',
  createdAt: `2026-12-23T05:${String(10 + seq)}:00.000Z`,
  clientCreatedAt: null,
  editedAt: null,
  deletedAt: null,
  rowVersion: 1,
  ...changes,
});
const THREAD = [
  message(1, { createdAt: '2026-12-22T09:00:00.000Z' }),
  message(2),
  message(3, { body: 'صورة الموقع في طلب المعلومات.' }),
];

interface Fake {
  readonly sent: { method: string; path: string; body: unknown }[];
  /** The next message posted is refused. */
  refuseNext: boolean;
}

async function serve(page: Page, conversations: readonly ChatConversation[] = [DIRECT, CHANNEL]) {
  await page.clock.setFixedTime('2026-12-23T06:00:00.000Z');
  await fakeServer(page, {
    signedIn: true,
    permissions: [
      'chat_dm:view',
      'chat_dm:create',
      'chat_channel:view',
      'chat_channel:create',
      'chat_message:create',
      'chat_message:edit',
      'chat_message:delete',
    ],
  });
  const fake: Fake = { sent: [], refuseNext: false };
  const threads = new Map<string, ChatMessage[]>([
    [DIRECT.id, [...THREAD]],
    [CHANNEL.id, [message(1, { conversationId: CHANNEL.id })]],
  ]);
  const members: ChatMember[] = [
    {
      ...person('0a001', 'Huda Karim', 'Marina Estates'),
      userId: ME,
      role: 'admin',
      active: true,
      mayRemove: false,
    },
    { ...YUSUF, role: 'member', active: true, mayRemove: true },
  ];
  const base = `/api/v1/projects/${PROJECT.projectId}/chat`;
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const asked = route.request();
      const url = new URL(asked.url());
      const path = url.pathname.slice(base.length);
      const method = asked.method();
      const body: unknown = method === 'GET' || method === 'DELETE' ? null : asked.postDataJSON();
      if (method !== 'GET') fake.sent.push({ method, path, body });
      if (path === '/recipients') return route.fulfill({ json: { items: [YUSUF, LINA] } });
      if (path.endsWith('/members'))
        return route.fulfill({ json: { items: members, addable: [LINA], ownCompanyOnly: false } });
      if (path === '/conversations') {
        return route.fulfill({ json: { items: conversations, nextCursor: null } });
      }
      if (path === '/dms') return route.fulfill({ status: 201, json: DIRECT });
      if (path.endsWith('/read')) return route.fulfill({ status: 200, json: DIRECT });
      const threadOf = /^\/conversations\/([^/]+)\/messages$/.exec(path)?.[1];
      if (threadOf !== undefined) {
        const held = threads.get(threadOf) ?? [];
        if (method === 'GET') {
          const after = Number(url.searchParams.get('changedAfter') ?? 0);
          const items = held.filter((one) => one.changeNo > after);
          return route.fulfill({ json: { items, more: false } });
        }
        if (fake.refuseNext) {
          fake.refuseNext = false;
          return route.fulfill({
            status: 429,
            contentType: 'application/problem+json',
            json: {
              type: 'about:blank',
              title: 'Too Many Requests',
              status: 429,
              code: 'RATE_LIMITED',
              requestId: 'req-chat',
            },
          });
        }
        const posted = body as { body: string; clientMsgId: string };
        const seq = held.length + 1;
        const saved = message(seq, {
          ...posted,
          conversationId: threadOf,
          senderUserId: ME,
          senderName: 'Huda Karim',
          createdAt: '2026-12-23T06:00:00.000Z',
        });
        threads.set(threadOf, [...held, saved]);
        return route.fulfill({ status: 201, json: saved });
      }
      return route.fulfill({ status: 404, json: {} });
    },
  );
  return fake;
}

const list = `/projects/${PROJECT.projectId}/chat`;

/** At each width: nothing runs off the side and nothing serious is wrong with it. */
async function sweep(page: Page, name: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => outsideTheViewport(page), `${name} at ${String(width)}`).toEqual([]);
    expect(await seriousViolations(page), `${name} at ${String(width)}`).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${String(width)}.png` });
  }
}

test('reads a conversation in English and in Arabic, at every width', async ({ page }) => {
  await serve(page);
  await page.goto(`${list}/${DIRECT.id}`);
  await expect(page.getByRole('log')).toContainText('grid B-3');
  await expect(page.getByText(/not formal notices/).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole('log').getByText('New', { exact: true })).toBeVisible();
  await sweep(page, 'chat-direct');
  await switchToArabic(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('المحادثات');
  await sweep(page, 'chat-direct-ar');
});

test('says which messages a company does not see, and who is in the channel', async ({ page }) => {
  await serve(page);
  await page.goto(`${list}/${CHANNEL.id}`);
  await expect(
    page.getByText(/Messages before 21\D+Dec\D+2026.*10:00.*are not shown to your company/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Members' }).click();
  await expect(page.getByRole('dialog')).toContainText('Yusuf Amin');
  await expect(page.getByRole('button', { name: 'Leave channel' })).toBeVisible();
  await sweep(page, 'chat-members');
});

test('a phone shows the list, then the conversation, and back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serve(page);
  await page.goto(list);
  await expect(page.getByRole('link', { name: /Level 7 corridor/ })).toBeVisible();
  await expect(page.getByRole('log')).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/chat-list-390.png` });
  await page.getByRole('link', { name: /Yusuf Amin/ }).click();
  await expect(page.getByRole('log')).toBeVisible();
  // The box to write in is on the screen without scrolling, with the notice above the messages.
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeInViewport({ ratio: 1 });
  await expect(page.getByText(/not formal notices/).filter({ visible: true })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/chat-phone-thread-390.png` });
  await expect(page.getByRole('navigation', { name: 'Conversations' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to conversations' }).click();
  await expect(page.getByRole('navigation', { name: 'Conversations' })).toBeVisible();
});

test('sends with the keyboard, and sends again what did not get there', async ({ page }) => {
  const fake = await serve(page);
  await page.goto(`${list}/${DIRECT.id}`);
  const box = page.getByRole('textbox', { name: 'Message' });
  fake.refuseNext = true;
  await box.fill('On my way.');
  await box.press('Enter');
  await expect(page.getByText('Not sent.')).toBeVisible();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Not sent.')).toHaveCount(0);
  await expect(page.getByRole('log')).toContainText('On my way.');
  await expect(box).toHaveValue('');

  const posts = fake.sent.filter((one) => one.path.endsWith('/messages'));
  expect(posts).toHaveLength(2);
  // The same message both times, so that the server can tell.
  expect(posts[1]?.body).toEqual(posts[0]?.body);
});

test('starts a direct message from the people one may write to', async ({ page }) => {
  const fake = await serve(page, []);
  await page.goto(list);
  await expect(page.getByRole('heading', { name: 'No conversations yet' })).toBeVisible();
  await page.getByRole('button', { name: 'New message' }).click();
  await page.getByRole('button', { name: /Yusuf Amin/ }).click();
  await expect(page).toHaveURL(new RegExp(`/chat/${DIRECT.id}$`));
  expect(fake.sent[0]).toMatchObject({ path: '/dms', body: { targetUserId: YUSUF.userId } });
});
