import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { PROJECT, fakeServer, seriousViolations } from './support';

/**
 * A blocker written where there is no signal (docs/design/offline-drafts.md): a real browser, the
 * network cut under it, and IndexedDB as it is on a phone.
 */
const URL_PATH = `/projects/${PROJECT.projectId}/blockers`;
const ACTIVITY = '0190c7a1-0000-7000-8000-0000000000a1';

interface Fake {
  isDown: boolean;
  refuseWith: string | null;
  readonly raised: Record<string, unknown>[];
}

async function server(page: Page, fake: Fake, userId = 'one') {
  await fakeServer(page, {
    signedIn: true,
    permissions: ['blocker:create', 'blocker:view'],
  });
  const down = () => fake.isDown;
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => {
      if (down()) return route.abort('internetdisconnected');
      const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
      if (path === '/auth/draft-key') {
        return route.fulfill({
          json: { owner: `${userId}:gulf`, key: Buffer.alloc(32, userId).toString('base64') },
        });
      }
      if (path.endsWith('/blocker-choices')) {
        return route.fulfill({
          json: {
            organisationId: '0190c7a1-0000-7000-8000-00000000000a',
            activities: [{ id: ACTIVITY, code: 'A100', nameEn: 'Ground slab', nameAr: null }],
            activitiesTruncated: false,
            companies: [],
          },
        });
      }
      if (path.endsWith('/blockers') && route.request().method() === 'POST') {
        if (fake.refuseWith !== null) {
          return route.fulfill({
            status: 422,
            contentType: 'application/problem+json',
            json: {
              type: 'about:blank',
              title: 'Refused',
              status: 422,
              code: fake.refuseWith,
              requestId: 'req-e2e',
            },
          });
        }
        fake.raised.push(route.request().postDataJSON() as Record<string, unknown>);
        return route.fulfill({
          status: 201,
          json: { blockerId: ACTIVITY, ref: 'BLK-1', created: true },
        });
      }
      return route.fallback();
    },
  );
}

const newFake = (): Fake => ({ isDown: false, refuseWith: null, raised: [] });

async function cut(context: BrowserContext, fake: Fake, isDown: boolean) {
  fake.isDown = isDown;
  await context.setOffline(isDown);
}

async function fill(page: Page, title: string) {
  await page.getByLabel('What is blocked').fill(title);
  await page.getByLabel('Activity').selectOption(ACTIVITY);
  await page.getByLabel('Why').selectOption('preceding_work');
  await page.getByLabel('How bad').selectOption('stopped');
  await page.getByLabel('Needed by').fill('2026-12-30');
}

const waiting = (page: Page) => page.getByRole('region', { name: 'Waiting to be sent' });
const raise = (page: Page) => page.getByRole('button', { name: 'Raise', exact: true }).click();

test('a blocker raised without a signal waits, and is sent once when it is back', async ({
  page,
  context,
}) => {
  const fake = newFake();
  await server(page, fake);
  await page.goto(URL_PATH);
  await expect(page.getByLabel('What is blocked')).toBeVisible();

  await cut(context, fake, true);
  await fill(page, 'Slab not cast');
  await raise(page);

  await expect(waiting(page)).toContainText('Slab not cast');
  await expect(waiting(page)).toContainText('Waiting for a signal');
  expect(await seriousViolations(page)).toEqual([]);
  expect(fake.raised).toHaveLength(0);

  await cut(context, fake, false);

  await expect(waiting(page)).toContainText('Nothing is waiting.');
  expect(fake.raised).toHaveLength(1);
  expect(fake.raised[0]).toMatchObject({ titleEn: 'Slab not cast', wbsNodeId: ACTIVITY });
});

test('what was being written is there again after the tab closed', async ({ page, context }) => {
  const fake = newFake();
  await server(page, fake);
  await page.goto(URL_PATH);
  await expect(page.getByLabel('What is blocked')).toBeVisible();
  await cut(context, fake, true);
  await page.getByLabel('What is blocked').fill('Half a sentence');
  await expect(page.getByText('Kept on this device.')).toBeVisible();
  await page.close();

  await cut(context, fake, false);
  const again = await context.newPage();
  await server(again, fake);
  await again.goto(URL_PATH);

  await expect(again.getByLabel('What is blocked')).toHaveValue('Half a sentence');
  expect(fake.raised).toHaveLength(0);
});

test('a raised blocker survives a closed tab and is sent once', async ({ page, context }) => {
  const fake = newFake();
  await server(page, fake);
  await page.goto(URL_PATH);
  await expect(page.getByLabel('What is blocked')).toBeVisible();
  await cut(context, fake, true);
  await fill(page, 'No scaffold');
  await raise(page);
  await expect(waiting(page)).toContainText('No scaffold');
  await page.close();

  await cut(context, fake, false);
  const again = await context.newPage();
  await server(again, fake);
  await again.goto(URL_PATH);

  await expect.poll(() => fake.raised.length).toBe(1);
  await expect(waiting(again)).toContainText('Nothing is waiting.');
  expect(fake.raised).toHaveLength(1);
});

test('a refusal keeps the draft with its reason, to be corrected', async ({ page }) => {
  const fake = newFake();
  fake.refuseWith = 'BLOCKER_HOLDER_UNRESOLVED';
  await server(page, fake);
  await page.goto(URL_PATH);
  await fill(page, 'Lift shaft');
  await raise(page);

  await expect(waiting(page)).toContainText('Refused by the server');
  await expect(waiting(page)).toContainText('Choose who holds the blocker.');

  fake.refuseWith = null;
  await waiting(page).getByRole('button', { name: 'Correct it' }).click();
  await expect(page.getByLabel('What is blocked')).toHaveValue('Lift shaft');
  await raise(page);

  await expect(waiting(page)).toContainText('Nothing is waiting.');
  expect(fake.raised).toHaveLength(1);
});

test('another person on the same device sees nothing of it', async ({ page, context }) => {
  const fake = newFake();
  await server(page, fake);
  await page.goto(URL_PATH);
  await expect(page.getByLabel('What is blocked')).toBeVisible();
  await cut(context, fake, true);
  await fill(page, 'Private words');
  await raise(page);
  await expect(waiting(page)).toContainText('Private words');
  await page.close();

  await cut(context, fake, false);
  const other = await context.newPage();
  await server(other, fake, 'two');
  await other.goto(URL_PATH);

  await expect(waiting(other)).toContainText('Nothing is waiting.');
  await expect(other.getByText('Private words')).toHaveCount(0);
  expect(fake.raised).toHaveLength(0);
});

test('signing out says what is unsent before anything is removed', async ({ page }) => {
  const fake = newFake();
  fake.refuseWith = 'STAGE_GATE_CLOSED';
  await server(page, fake);
  await page.goto(URL_PATH);
  await fill(page, 'Kept one');
  await raise(page);
  await expect(waiting(page)).toContainText('Kept one');
  const signOut = async () => {
    await page.getByRole('button', { name: /Account menu/ }).click();
    await page.getByRole('button', { name: /Sign out/ }).click();
  };

  let asked = '';
  page.once('dialog', (dialog) => {
    asked = dialog.message();
    void dialog.dismiss();
  });
  await signOut();
  await expect.poll(() => asked).toContain('1 draft has not been sent');
  await page.reload();
  await expect(waiting(page)).toContainText('Kept one');

  page.once('dialog', (dialog) => void dialog.accept());
  await signOut();
  await expect(page).toHaveURL(/signed-out/);
  const left = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const open = indexedDB.open('pm.drafts');
        open.onsuccess = () => {
          const count = open.result.transaction('drafts').objectStore('drafts').count();
          count.onsuccess = () => {
            resolve(count.result);
          };
        };
      }),
  );
  expect(left).toBe(0);
});

/** The file store and the attachment routes; `failPuts` uploads are cut before they arrive. */
async function files(page: Page, fake: Fake, store: { names: string[]; failPuts: number }) {
  const attachment = (name: string) => ({
    id: ACTIVITY,
    projectId: PROJECT.projectId,
    recordType: 'blocker',
    recordId: ACTIVITY,
    filename: name,
    contentType: 'image/jpeg',
    sizeBytes: 4,
    status: 'quarantined',
    refusalReason: null,
    createdAt: '2026-12-23T08:00:00.000Z',
  });
  let slot = '';
  await page.route('https://storage.test/**', async (route) => {
    if (fake.isDown || store.failPuts > 0) {
      store.failPuts -= 1;
      return route.abort('internetdisconnected');
    }
    return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.route(
    (url) => url.pathname.startsWith('/api/') && url.pathname.includes('/attachments'),
    async (route) => {
      if (fake.isDown) return route.abort('internetdisconnected');
      const request = route.request();
      if (request.method() === 'GET') {
        return route.fulfill({
          json: { items: store.names.map(attachment), nextCursor: null },
        });
      }
      if (request.url().endsWith('/complete')) {
        store.names.push(slot);
        return route.fulfill({ json: attachment(slot) });
      }
      slot = (request.postDataJSON() as { filename: string }).filename;
      return route.fulfill({
        status: 201,
        json: {
          attachment: { ...attachment(slot), status: 'pending_upload' },
          upload: {
            url: `https://storage.test/${slot}`,
            method: 'PUT',
            headers: {},
            expiresAt: '2026-12-23T08:15:00.000Z',
          },
        },
      });
    },
  );
}

const picture = (name: string) => ({
  name,
  mimeType: 'image/jpeg',
  buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
});

test('photos taken without a signal go with the blocker, each once, under neutral names', async ({
  page,
  context,
}) => {
  const fake = newFake();
  const store = { names: [] as string[], failPuts: 0 };
  await server(page, fake);
  await files(page, fake, store);
  await page.goto(URL_PATH);
  await expect(page.getByLabel('What is blocked')).toBeVisible();

  await cut(context, fake, true);
  await fill(page, 'Water in the pit');
  await page.getByLabel('Photos').setInputFiles([picture('IMG Ahmed 1.jpg'), picture('two.jpg')]);
  await expect(page.getByText('Photo 2', { exact: true })).toBeVisible();
  await raise(page);
  await expect(waiting(page)).toContainText('Water in the pit');

  // The first upload of the first try is lost on the way.
  store.failPuts = 1;
  await cut(context, fake, false);
  await expect.poll(() => store.failPuts).toBeLessThanOrEqual(0);
  expect(store.names).toHaveLength(0);
  await page.reload();

  await expect.poll(() => store.names.length).toBe(2);
  await expect(waiting(page)).toContainText('Nothing is waiting.');
  expect(new Set(store.names).size).toBe(2);
  for (const name of store.names) expect(name).toMatch(/^photo-[0-9a-f]{8}\.jpg$/);
});

test('a part of the frame that could not be fetched does not take the page with it', async ({
  page,
}) => {
  const fake = newFake();
  await server(page, fake);
  // As when the signal drops before the header's bell has arrived.
  await page.route(/notification-bell/, (route) => route.abort('internetdisconnected'));
  await page.goto(URL_PATH);

  await expect(page.getByLabel('What is blocked')).toBeVisible();
});
