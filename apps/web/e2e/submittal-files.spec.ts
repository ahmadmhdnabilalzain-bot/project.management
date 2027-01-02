import { expect, test, type Page } from '@playwright/test';
import { startStorage, type Storage } from './edge-server';
import { plainSheet } from './sheet-fixtures';
import { FILES, submittals } from './submittal-data';
import { fakeServer, PROJECT, servePrecheck } from './support';

// Files of a draft, with the bytes crossing origins as they do in an installation: the browser
// enforces the storage's CORS rule both ways.

let storage: Storage;
const sheet = plainSheet([1684, 2384]);

test.beforeAll(async () => {
  storage = await startStorage(() => sheet);
});
test.afterAll(async () => {
  await storage.close();
});

const [, , draft] = submittals('en');
const [, ready] = FILES;
const api = `/api/v1/projects/${PROJECT.projectId}`;

/** What the page asked the API to do to the draft's files. */
async function serve(page: Page): Promise<string[]> {
  const asked: string[] = [];
  await fakeServer(page, { signedIn: true, permissions: ['submittal:view'] });
  await page.route(
    (url) => url.pathname.startsWith(`${api}/submittals`),
    async (route) => {
      if (route.request().method() !== 'GET')
        asked.push(`name ${route.request().postData() ?? ''}`);
      await route.fulfill({ json: draft });
    },
  );
  await page.route(
    (url) => url.pathname.startsWith(`${api}/attachments`),
    async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname.endsWith('/download')) {
        const url = `${storage.origin}/sheet.pdf?t=${storage.token}`;
        const download = { url, method: 'GET', headers: {}, expiresAt: ready?.createdAt };
        return route.fulfill({ json: { filename: ready?.filename, download } });
      }
      if (pathname.endsWith('/complete')) {
        asked.push('complete');
        return route.fulfill({ json: { ...ready, status: 'quarantined' } });
      }
      if (route.request().method() === 'POST') {
        const upload = {
          url: `${storage.origin}/upload`,
          method: 'PUT',
          headers: { 'content-type': 'application/pdf', 'content-length': String(sheet.length) },
          expiresAt: ready?.createdAt,
        };
        return route.fulfill({
          status: 201,
          json: { attachment: { ...ready, status: 'pending_upload' }, upload },
        });
      }
      const items = FILES.filter((entry) => entry.recordId === draft?.revisionId);
      return route.fulfill({ json: { items, nextCursor: null } });
    },
  );
  await servePrecheck(page);
  await page.goto(`/projects/${PROJECT.projectId}/document-control/submittals/${draft?.id ?? ''}`);
  return asked;
}

test.use({ viewport: { width: 390, height: 844 } });

test('a file goes to storage, is confirmed, then named', async ({ page }) => {
  const asked = await serve(page);
  await page.getByLabel('What the file is').selectOption('supporting');
  await page
    .getByLabel('Choose a file')
    .setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: sheet });
  await page.getByRole('button', { name: 'Upload' }).click();
  await expect.poll(() => asked).toEqual(['complete', 'name {"role":"supporting"}']);
  expect(storage.uploaded).toEqual([sheet.length]);
  await expect(page.getByText('The file was not added')).toBeHidden();
});

test('a ready PDF opens in the drawing viewer', async ({ page }) => {
  await serve(page);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('img', { name: `File ${ready?.filename ?? ''}` })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible();
});

// Once a page intercepts any request, Playwright answers preflights itself, so the two tests above
// cannot see the rule. This one intercepts nothing, and the browser asks storage.
test('the bucket rule lets the web app upload', async ({ page }) => {
  await page.goto('/');
  const status = await page.evaluate(
    (url) =>
      new Promise<number>((resolve) => {
        const request = new XMLHttpRequest();
        request.open('PUT', url);
        request.setRequestHeader('content-type', 'application/pdf');
        request.addEventListener('load', () => {
          resolve(request.status);
        });
        request.addEventListener('error', () => {
          resolve(0);
        });
        request.send(new Blob(['%PDF-1.7']));
      }),
    `${storage.origin}/upload`,
  );
  expect(status).toBe(200);
});
