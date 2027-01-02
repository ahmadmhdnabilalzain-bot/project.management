import type { ChatThread, ChatThreadMessage } from '@pm/contracts';
import { expect, test, type Page } from '@playwright/test';
import { id, RECORDS, serveBlockers } from './blocker-data';
import { outsideTheViewport, PROJECT, seriousViolations, switchToArabic } from './support';

// The two threads on a blocker's page, over a fake API with synthetic people. With SCREENSHOT_DIR
// set, the same run also writes the pictures used in the pull request.

const SHOTS = process.env['SCREENSHOT_DIR'];
const WIDTHS = [390, 834, 1440] as const;
const ME = '0190c7a1-0000-7000-8000-000000000003';

const message = (seq: number, body: string, senderName: string, company: string) =>
  ({
    id: id(`0d00${String(seq)}`),
    seq,
    changeNo: seq,
    senderUserId: senderName === 'Mariam Haddad' ? ME : id('0a002'),
    senderName,
    organisationName: company,
    organisationNameAr: null,
    clientMsgId: id(`0e00${String(seq)}`),
    body,
    createdAt: `2026-12-22T0${String(seq)}:00:00.000Z`,
    clientCreatedAt: null,
  }) satisfies ChatThreadMessage;

async function serve(page: Page) {
  await serveBlockers(page, ['blocker:view', 'chat_dm:view', 'chat_message:create']);
  const held: Record<string, ChatThreadMessage[]> = {
    shared: [
      message(1, 'The hangers arrive on Thursday.', 'Yusuf Amin', 'Harbour Consult'),
      message(2, 'نحتاج إلى فراغ السقف قبل الأحد.', 'Mariam Haddad', 'Gulf Build'),
    ],
    internal: [message(1, 'Record the idle crew every day.', 'Mariam Haddad', 'Gulf Build')],
  };
  const summary = (scope: ChatThread['scope']): ChatThread => {
    const lastSeq = held[scope]?.length ?? 0;
    return {
      scope,
      lastSeq,
      lastMessageAt: null,
      lastReadSeq: 0,
      unread: lastSeq,
      unreadCapped: false,
      lastChangeNo: lastSeq,
    };
  };
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/chat/records/`),
    (route) => {
      const asked = route.request();
      const url = new URL(asked.url());
      const [scope = '', what] = url.pathname.split('/threads/')[1]?.split('/') ?? [];
      if (scope === '') {
        return route.fulfill({ json: { items: [summary('shared'), summary('internal')] } });
      }
      if (what === 'read') {
        return route.fulfill({ json: summary(scope as ChatThread['scope']) });
      }
      const messages = held[scope] ?? [];
      if (asked.method() === 'GET') {
        const after = Number(url.searchParams.get('changedAfter') ?? 0);
        const items = messages.filter((one) => one.changeNo > after);
        return route.fulfill({ json: { items, more: false } });
      }
      const { body } = asked.postDataJSON() as { body: string };
      const saved = message(messages.length + 1, body, 'Mariam Haddad', 'Gulf Build');
      messages.push(saved);
      return route.fulfill({ status: 201, json: saved });
    },
  );
}

const record = `/projects/${PROJECT.projectId}/blockers/${RECORDS[0]?.id ?? ''}`;

/** At each width: nothing runs off the side and nothing serious is wrong with it. */
async function sweep(page: Page, name: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => outsideTheViewport(page), `${name} at ${String(width)}`).toEqual([]);
    expect(await seriousViolations(page), `${name} at ${String(width)}`).toEqual([]);
    if (SHOTS) {
      await page.screenshot({ path: `${SHOTS}/${name}-${String(width)}.png`, fullPage: true });
    }
  }
}

test('reads and writes both threads, in English and in Arabic, at every width', async ({
  page,
}) => {
  await serve(page);
  await page.goto(record);
  const panel = page.getByRole('region', { name: 'Discussion' });
  await expect(panel.getByRole('log')).toContainText('Thursday');
  await panel.getByRole('textbox', { name: 'Message' }).fill('Noted, thank you.');
  await panel.getByRole('textbox', { name: 'Message' }).press('Enter');
  await expect(panel.getByRole('log')).toContainText('Noted, thank you.');
  await sweep(page, 'blocker-discussion');

  await page.setViewportSize({ width: 1440, height: 900 });
  await panel.getByRole('button', { name: /Your company only/ }).click();
  await expect(panel.getByRole('log')).toContainText('idle crew');
  await sweep(page, 'blocker-discussion-own');

  await page.setViewportSize({ width: 1440, height: 900 });
  await switchToArabic(page);
  await expect(page.getByRole('region', { name: 'المناقشة' })).toBeVisible();
  await sweep(page, 'blocker-discussion-ar');
});
