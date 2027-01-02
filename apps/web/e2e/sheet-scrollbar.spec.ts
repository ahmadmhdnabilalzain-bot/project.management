import { expect, test, type Locator, type Page } from '@playwright/test';
import { answerNoModel, DETAIL } from './drawing-data';
import { PLAIN_PAGES, plainSheet } from './sheet-fixtures';
import { fakeServer, PROJECT } from './support';

// Headless Chromium hides scrollbars, and with them any loop a scrollbar causes: content that
// brings one in gets narrower, so shorter, so the bar goes, and the sheet is drawn again.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const FILE = '/sheet-under-test.pdf';
const WIDTHS = [1024, 1100, 1280, 1440] as const;
/** Every 12 px, and the sizes the loop was seen at: coarser, and a shape slips through. */
const HEIGHTS = [
  ...new Set([
    ...Array.from({ length: 39 }, (_, step) => 640 + step * 12),
    742,
    808,
    850,
    916,
    920,
    928,
    736,
  ]),
].sort((a, b) => a - b);

async function openSheetOf(page: Page, pdf: Buffer): Promise<Locator> {
  await fakeServer(page, { signedIn: true, permissions: ['drawing:view', 'drawing:download'] });
  await page.route(
    (url) => url.pathname === FILE,
    (route) => route.fulfill({ contentType: 'application/pdf', body: pdf }),
  );
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/drawings`),
    (route) =>
      route.fulfill({
        json: new URL(route.request().url()).pathname.endsWith('/file')
          ? {
              url: new URL(FILE, route.request().url()).href,
              expiresAt: '2026-12-22T12:00:00.000Z',
              filename: 'sheet.pdf',
              contentType: 'application/pdf',
            }
          : DETAIL,
      }),
  );
  await answerNoModel(page);
  await page.goto(`/projects/${PROJECT.projectId}/document-control/drawings/${DETAIL.id}`);
  const sheet = page.getByRole('img', { name: /^Sheet of/ });
  await expect
    .poll(() => sheet.evaluate((c: HTMLCanvasElement) => c.clientWidth))
    .toBeGreaterThan(300);
  return sheet;
}

/** How often the sheet is resized or redrawn once the window has had time to settle. */
const redraws = (sheet: Locator) =>
  sheet.evaluate(
    (canvas) =>
      new Promise<number>((resolve) => {
        const frames = (count: number, then: () => void) => {
          if (count === 0) then();
          else
            requestAnimationFrame(() => {
              frames(count - 1, then);
            });
        };
        frames(4, () => {
          let changes = 0;
          const watch = new MutationObserver((records) => {
            changes += records.length;
          });
          watch.observe(canvas, { attributes: true });
          frames(5, () => {
            watch.disconnect();
            resolve(changes);
          });
        });
      }),
  );

/** Longer than the viewer waits before it takes the frame's true width, once. */
const SETTLED_MS = 1_500;

/**
 * Whether the sheet is still being redrawn. A first burst may be that one late redraw, which an
 * earlier size set going, so a size is judged again after it.
 */
async function isRestless(page: Page, sheet: Locator): Promise<boolean> {
  if ((await redraws(sheet)) === 0) return false;
  await page.waitForTimeout(SETTLED_MS);
  return (await redraws(sheet)) > 0;
}

// A shard for each shape and width, so that they run side by side.
for (const [shape, size] of Object.entries(PLAIN_PAGES)) {
  for (const width of WIDTHS) {
    test(`a ${shape} sheet settles at every height, ${String(width)} wide, where scrollbars take room`, async ({
      page,
    }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width, height: HEIGHTS[0] ?? 640 });
      const sheet = await openSheetOf(page, plainSheet(size));
      const restless: string[] = [];
      for (const height of HEIGHTS) {
        await page.setViewportSize({ width, height });
        if (await isRestless(page, sheet)) restless.push(`${String(width)}x${String(height)}`);
      }
      expect(restless, 'window sizes at which the sheet keeps redrawing').toEqual([]);
    });
  }
}
