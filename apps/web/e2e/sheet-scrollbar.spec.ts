import { expect, test } from '@playwright/test';
import { DETAIL } from './drawing-data';
import { landscapeSheet } from './sheet-fixtures';
import { fakeServer, PROJECT } from './support';

// Headless Chromium hides scrollbars, and with them any loop a scrollbar causes: a sheet that
// brings one in gets narrower, so shorter, so the bar goes, and the sheet is drawn again.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const FILE = '/sheet-under-test.pdf';

test('settles at every window height, where scrollbars take room', async ({ page }) => {
  test.setTimeout(120_000);
  const pdf = landscapeSheet();
  await fakeServer(page, { signedIn: true, permissions: ['drawing:view', 'drawing:download'] });
  await page.route(
    (url) => url.pathname === FILE,
    (route) => route.fulfill({ contentType: 'application/pdf', body: pdf }),
  );
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/drawings`),
    (route) =>
      route.fulfill({
        json: route.request().url().endsWith('/file')
          ? {
              url: new URL(FILE, route.request().url()).href,
              expiresAt: '2026-12-22T12:00:00.000Z',
              filename: 'sheet.pdf',
              contentType: 'application/pdf',
            }
          : DETAIL,
      }),
  );
  await page.setViewportSize({ width: 1280, height: 626 });
  await page.goto(`/projects/${PROJECT.projectId}/document-control/drawings/${DETAIL.id}`);
  const sheet = page.getByRole('img', { name: /^Sheet of/ });
  await expect
    .poll(() => sheet.evaluate((c: HTMLCanvasElement) => c.clientWidth))
    .toBeGreaterThan(300);

  // The window heights around the one where the sheet is as tall as its frame.
  for (let height = 590; height <= 670; height += 2) {
    await page.setViewportSize({ width: 1280, height });
    await page.waitForTimeout(150);
    const redraws = await sheet.evaluate(
      (canvas) =>
        new Promise<number>((resolve) => {
          let changes = 0;
          const watch = new MutationObserver((records) => {
            changes += records.length;
          });
          watch.observe(canvas, { attributes: true });
          setTimeout(() => {
            watch.disconnect();
            resolve(changes);
          }, 250);
        }),
    );
    expect(redraws, `redrawing for ever at height ${String(height)}`).toBe(0);
  }
});
