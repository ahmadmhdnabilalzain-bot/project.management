import { expect, test, type Page } from '@playwright/test';
import { DETAIL } from './drawing-data';
import {
  buildApp,
  contentSecurityPolicy,
  startEdge,
  startStorage,
  type Server,
  type Storage,
} from './edge-server';
import { jbig2Sheet, jpxSheet, longSheet, unembeddedFontSheet } from './sheet-fixtures';
import { fakeServer, PROJECT } from './support';

// The sheet viewer as an installation runs it: the built app under the edge's own content
// security policy, the file on another origin.

let file = longSheet();
let storage: Storage;
let edge: Server;
let app: Awaited<ReturnType<typeof buildApp>>;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  app = await buildApp();
  storage = await startStorage(() => file);
  edge = await startEdge(app.dir, await contentSecurityPolicy(storage.origin));
});

test.afterAll(async () => {
  await Promise.all([edge.close(), storage.close(), app.remove()]);
});

test.beforeEach(() => {
  storage.token = '1';
  storage.served.length = 0;
});

async function openDrawing(page: Page, origin: string) {
  await fakeServer(page, { signedIn: true, permissions: ['drawing:view', 'drawing:download'] });
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/drawings`),
    (route) =>
      route.fulfill({
        json: route.request().url().endsWith('/file')
          ? {
              url: `${storage.origin}/sheet.pdf?t=${storage.token}`,
              expiresAt: '2026-12-22T12:00:00.000Z',
              filename: 'sheet.pdf',
              contentType: 'application/pdf',
            }
          : DETAIL,
      }),
  );
  await page.goto(
    `${origin}/projects/${PROJECT.projectId}/document-control/drawings/${String(DETAIL.id)}`,
  );
}

/** The grey level, 0 black to 255 white, at a point given as fractions of the sheet. */
const greyAt = (page: Page, x: number, y: number) =>
  page.getByRole('img', { name: /^Sheet of/ }).evaluate(
    (canvas: HTMLCanvasElement, point) => {
      const context = canvas.getContext('2d');
      if (!context || canvas.width < 300) return -1;
      const [red, , , alpha] = context.getImageData(
        Math.floor(point.x * canvas.width),
        Math.floor(point.y * canvas.height),
        1,
        1,
      ).data;
      return alpha === 0 ? -1 : (red ?? -1);
    },
    { x, y },
  );

async function expectInk(page: Page, dark: readonly number[][], light: readonly number[][]) {
  for (const [x = 0, y = 0] of dark) {
    await expect
      .poll(() => greyAt(page, x, y), `dark at ${String(x)},${String(y)}`)
      .toBeLessThan(60);
    expect(await greyAt(page, x, y)).toBeGreaterThanOrEqual(0);
  }
  for (const [x = 0, y = 0] of light) {
    expect(await greyAt(page, x, y), `light at ${String(x)},${String(y)}`).toBeGreaterThan(200);
  }
}

const QUARTERS_DARK = [
  [0.25, 0.25],
  [0.75, 0.75],
];
const QUARTERS_LIGHT = [
  [0.75, 0.25],
  [0.25, 0.75],
];
// Where the embedded metrics put the substitute font's circle (13% to 86% of the sheet). A system
// glyph standing in for a missing font is far smaller and leaves the last two points white.
const CIRCLE_DARK = [
  [0.5, 0.5],
  [0.75, 0.5],
  [0.5, 0.2],
];
const CORNERS = [
  [0.03, 0.03],
  [0.97, 0.97],
];

for (const kind of [
  { name: 'a JPEG 2000 scan', make: jpxSheet, dark: QUARTERS_DARK, light: QUARTERS_LIGHT },
  { name: 'a JBIG2 scan', make: jbig2Sheet, dark: QUARTERS_DARK, light: QUARTERS_LIGHT },
  {
    name: 'a font it does not embed',
    make: unembeddedFontSheet,
    dark: CIRCLE_DARK,
    light: CORNERS,
  },
]) {
  test(`draws ${kind.name} under the edge's policy`, async ({ page }) => {
    file = kind.make();
    await openDrawing(page, edge.origin);
    await expectInk(page, kind.dark, kind.light);
  });
}

test('renews an expired link and carries on at the same page and zoom', async ({ page }) => {
  file = longSheet();
  await openDrawing(page, edge.origin);
  await expectInk(page, CIRCLE_DARK, CORNERS);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const width = () => page.getByRole('img', { name: /^Sheet of/ }).evaluate((c) => c.clientWidth);
  const zoomed = await width();

  storage.token = '2';
  await page.getByRole('button', { name: 'Next page' }).click();

  await expect(page.getByText('Page 2 of 2')).toBeVisible();
  await expect.poll(() => storage.served.includes('2')).toBe(true);
  await expectInk(page, CIRCLE_DARK, CORNERS);
  expect(await width()).toBeGreaterThanOrEqual(zoomed - 1);
});

test('cannot read a file from an origin the policy does not name', async ({ page }) => {
  const closed = await startEdge(app.dir, await contentSecurityPolicy(''));
  try {
    file = unembeddedFontSheet();
    await openDrawing(page, closed.origin);
    await expect(page.getByText('The sheet could not be shown')).toBeVisible();
    expect(storage.served).toEqual([]);
  } finally {
    await closed.close();
  }
});
