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
import {
  defectiveSheet,
  hairlineSheet,
  jbig2Sheet,
  oversizedScanSheet,
  jpxSheet,
  longSheet,
  unembeddedFontSheet,
} from './sheet-fixtures';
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
  await page.goto(`${origin}/projects/${PROJECT.projectId}/document-control/drawings/${DETAIL.id}`);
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

test('draws a sheet with a small defect all the same', async ({ page }) => {
  file = defectiveSheet();
  await openDrawing(page, edge.origin);
  await expectInk(page, CIRCLE_DARK, CORNERS);
});

test('says that a sheet is not complete when a picture on it is too large', async ({ page }) => {
  // The box beside the scan is drawn, so nothing but the note tells the reader of the gap.
  file = oversizedScanSheet();
  await openDrawing(page, edge.origin);
  await expect(page.getByRole('alert').filter({ hasText: 'is not complete' })).toBeVisible();
});

test('says nothing of the kind about a sheet drawn in full', async ({ page }) => {
  file = jbig2Sheet();
  await openDrawing(page, edge.origin);
  await expectInk(page, QUARTERS_DARK, QUARTERS_LIGHT);
  await expect(page.getByText('is not complete')).toHaveCount(0);
});

test('renews an expired link and carries on at the same page and zoom', async ({ page }) => {
  file = longSheet();
  await openDrawing(page, edge.origin);
  await expectInk(page, CIRCLE_DARK, CORNERS);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const width = () => page.getByRole('img', { name: /^Sheet of/ }).evaluate((c) => c.clientWidth);
  const zoomed = await width();

  storage.token = '2';
  await page.getByRole('button', { name: 'Next page' }).click();

  await expect(page.getByText('Page 2 of 2', { exact: true })).toBeVisible();
  await expect.poll(() => storage.served.includes('2')).toBe(true);
  await expectInk(page, CIRCLE_DARK, CORNERS);
  expect(await width()).toBeGreaterThanOrEqual(zoomed - 1);
});

/** The share of pixels along the middle row that are clearly black or clearly white. */
const crispness = (canvas: HTMLCanvasElement) => {
  const context = canvas.getContext('2d');
  if (!context) return 0;
  const { data } = context.getImageData(0, Math.floor(canvas.height / 2), canvas.width, 1);
  let crisp = 0;
  for (let i = 0; i < data.length; i += 4) {
    const grey = data[i] ?? 128;
    if (grey < 64 || grey > 192) crisp += 1;
  }
  return crisp / canvas.width;
};

/** Where the first band of ink starts and ends, in CSS pixels from the top of the page. */
const inkedRows = (canvas: HTMLCanvasElement) => {
  const context = canvas.getContext('2d');
  if (!context) return [];
  const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
  const rows: number[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      const at = (y * width + x) * 4;
      if ((data[at + 3] ?? 0) > 0 && (data[at] ?? 255) < 160) {
        rows.push(y);
        break;
      }
    }
  }
  const scale = canvas.clientWidth / canvas.width;
  const top = canvas.offsetTop;
  const first = rows[0] ?? -1;
  // The band ends where the rows stop following each other.
  const last = rows.find((row, i) => (rows[i + 1] ?? -1) !== row + 1) ?? -1;
  return [top + first * scale, top + last * scale].map(Math.round);
};

test.describe('a large sheet zoomed in', () => {
  test.use({ deviceScaleFactor: 3, viewport: { width: 1280, height: 800 } });

  test('draws the part on screen at the screen resolution and follows scrolling', async ({
    page,
  }) => {
    file = hairlineSheet();
    await openDrawing(page, edge.origin);
    const whole = page.getByRole('img', { name: /^Sheet of/ });
    const detail = page.getByTestId('sheet-detail');
    const frame = page.getByRole('region', { name: /^Sheet of/ });
    for (let step = 0; step < 4; step += 1) {
      await page.getByRole('button', { name: 'Zoom in' }).click();
    }

    await expect(detail).toBeVisible();
    // Sharp: one canvas pixel per screen pixel, where the whole page is capped and grey.
    await expect
      .poll(() => detail.evaluate((c: HTMLCanvasElement) => c.width / c.clientWidth))
      .toBeGreaterThan(2.5);
    expect(await whole.evaluate((c: HTMLCanvasElement) => c.width)).toBeLessThanOrEqual(4096);
    const sharp = await detail.evaluate(crispness);
    expect(sharp).toBeGreaterThan((await whole.evaluate(crispness)) + 0.2);
    expect(await detail.evaluate((c: HTMLCanvasElement) => c.width * c.height)).toBeLessThanOrEqual(
      8_000_000,
    );

    // It lies exactly over the page: the band starts and ends on the same rows in both.
    const [first = 0, last = 0] = await detail.evaluate(inkedRows);
    const [under = 0, underLast = 0] = await whole.evaluate(inkedRows);
    expect(first).toBeGreaterThan(0);
    expect(Math.abs(first - under)).toBeLessThanOrEqual(2);
    expect(Math.abs(last - underLast)).toBeLessThanOrEqual(2);

    await frame.evaluate((e) => {
      e.scrollTo(500, 300);
    });
    await expect
      .poll(() => detail.evaluate((c: HTMLCanvasElement) => [c.offsetLeft, c.offsetTop]))
      .toEqual([500, 300]);

    // Back at fit width the whole page is sharp by itself.
    for (let step = 0; step < 4; step += 1) {
      await page.getByRole('button', { name: 'Zoom out' }).click();
    }
    await expect(detail).toBeHidden();
  });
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
