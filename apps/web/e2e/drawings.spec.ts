import { expect, test, type Page } from '@playwright/test';
import { DETAIL, id, ISSUED, SHOWN, ROWS, sheetPdf, SUPERSEDED_COPY } from './drawing-data';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// The drawing register and one drawing, over a fake API with synthetic drawings. With
// SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

const SHEET_URL = '/e2e-sheet.pdf';
/** The marked copy, which is all the file route gives for a superseded revision. */
const MARKED_URL = '/e2e-sheet-marked.pdf';
let sheet: Buffer;
let markedSheet: Buffer;

test.beforeAll(async ({ browser }) => {
  sheet = await sheetPdf(browser, ISSUED);
  markedSheet = await sheetPdf(browser, SUPERSEDED_COPY);
});

async function serveDrawings(page: Page, language: 'en' | 'ar' = 'en') {
  // The purpose of issue is free text the party types, so the Arabic pictures carry it in Arabic.
  const detail =
    language === 'ar'
      ? {
          ...DETAIL,
          revisions: DETAIL.revisions.map((revision) => ({
            ...revision,
            reasonForIssue: 'صادر للتنفيذ',
          })),
        }
      : DETAIL;
  await fakeServer(page, {
    signedIn: true,
    permissions: ['drawing:view', 'drawing:download'],
    displayName: 'Mariam Haddad',
  });
  // A second origin and the real policy are covered by sheet-edge.spec.ts.
  await page.route(
    (url) => url.pathname === SHEET_URL || url.pathname === MARKED_URL,
    (route) =>
      route.fulfill({
        contentType: 'application/pdf',
        body: route.request().url().endsWith(MARKED_URL) ? markedSheet : sheet,
      }),
  );
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/drawings`),
    (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/file')) {
        return route.fulfill({
          json: {
            url: `${url.origin}${url.pathname.includes(id('0c201')) ? MARKED_URL : SHEET_URL}`,
            expiresAt: '2026-12-22T12:00:00.000Z',
            filename: 'MT-AR-L05-202.pdf',
            contentType: 'application/pdf',
          },
        });
      }
      if (!/drawings\/[^/]+$/.test(url.pathname)) {
        return route.fulfill({ json: { data: ROWS, page: { limit: 50, nextCursor: null } } });
      }
      // A drawing whose revisions this company was not granted.
      if (url.pathname.endsWith('/withheld')) {
        // As the server answers then: no current revision, and the one given is superseded.
        const given = detail.revisions.filter((revision) => revision.id === id('0c201'));
        return route.fulfill({
          json: {
            ...detail,
            currentRevision: null,
            publishedRevisionWithheld: true,
            revisions: given,
          },
        });
      }
      return route.fulfill({
        json: url.pathname.endsWith('/closed') ? { ...detail, revisions: [] } : detail,
      });
    },
  );
}

/** Waits until the first page of the sheet has been painted on the canvas. */
async function sheetDrawn(page: Page) {
  // The pages control appears only once the file is open.
  await expect(page.getByText(/^(Page 1 of 2|الصفحة 1 من 2)$/)).toBeVisible();
  const canvas = page.getByRole('img', { name: /MT-AR-L05-202/ });
  await expect(canvas).toBeVisible();
  await expect
    .poll(() =>
      canvas.evaluate((element: HTMLCanvasElement) => {
        const context = element.getContext('2d');
        if (!context || element.width < 400) return false;
        const { data } = context.getImageData(0, 0, element.width, element.height);
        for (let i = 0; i < data.length; i += 4) {
          if ((data[i + 3] ?? 0) > 0 && (data[i] ?? 255) < 100) return true;
        }
        return false;
      }),
    )
    .toBe(true);
}

/** Controls that sit side by side in the filter row must share their bottom edge. */
async function unevenFilterBottoms(page: Page): Promise<string[]> {
  return page.getByTestId('register-filters').evaluate((row) => {
    const boxes = [...row.querySelectorAll('input, select, button')]
      .filter((element) => !element.closest('dialog'))
      .map((element) => element.getBoundingClientRect());
    return boxes.flatMap((a, i) =>
      boxes
        .slice(i + 1)
        .filter((b) => a.top < b.bottom && b.top < a.bottom && Math.abs(a.bottom - b.bottom) > 0.5)
        .map((b) => `${String(a.bottom)} and ${String(b.bottom)}`),
    );
  });
}

/** A rounded card that holds rows must clip them, or their background squares off its corners. */
async function unclippedCards(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[class*="rounded-card"]')]
      .filter((card) => card.querySelector(':scope > ol, :scope > ul, :scope > div > table'))
      .filter((card) => {
        const style = getComputedStyle(card);
        return style.overflowX === 'visible' || style.overflowY === 'visible';
      })
      .map((card) => card.outerHTML.slice(0, 120)),
  );
}

/** The last controls sit at the far end of the viewer's toolbar, whichever way the page reads. */
async function endGap(page: Page): Promise<number> {
  return page.getByTestId('sheet-toolbar').evaluate((toolbar) => {
    const bar = toolbar.getBoundingClientRect();
    const last = toolbar.lastElementChild?.getBoundingClientRect();
    if (!last) return Number.NaN;
    return getComputedStyle(toolbar).direction === 'rtl'
      ? last.left - bar.left
      : bar.right - last.right;
  });
}

/** How many rows the toolbar's buttons stand on. */
const toolbarRows = (page: Page) =>
  page.getByTestId('sheet-toolbar').evaluate(
    (toolbar) =>
      new Set(
        [...toolbar.querySelectorAll('button')].map((button) => {
          const box = button.getBoundingClientRect();
          return Math.round(box.top + box.height / 2);
        }),
      ).size,
  );

/** Every icon of the toolbar at its full size: a padded button can squeeze one. */
const toolbarIconSizes = (page: Page) =>
  page.getByTestId('sheet-toolbar').evaluate((toolbar) =>
    [...toolbar.querySelectorAll('svg')].map((icon) => {
      const box = icon.getBoundingClientRect();
      return `${String(box.width)}x${String(box.height)}`;
    }),
  );

const register = `/projects/${PROJECT.projectId}/document-control`;
const screens = [
  { name: 'register', path: register, ready: 'MT-ST-L05-110' },
  { name: 'drawing', path: `${register}/drawings/${SHOWN.id}`, ready: 'C01' },
  {
    name: 'superseded',
    path: `${register}/drawings/${SHOWN.id}?rev=${id('0c201')}`,
    ready: 'C01',
  },
  { name: 'closed', path: `${register}/drawings/closed`, ready: 'Drawings|المخططات' },
  { name: 'withheld', path: `${register}/drawings/withheld`, ready: 'C01' },
] as const;

const widths = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

const shots = process.env['SCREENSHOT_DIR'];

for (const language of ['en', 'ar'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    for (const size of widths) {
      test.describe(`${language}, ${scheme}, ${size.name}`, () => {
        test.use({
          viewport: { width: size.width, height: size.height },
          locale: language,
          colorScheme: scheme,
          deviceScaleFactor: 2,
        });

        for (const screen of screens) {
          test(`${screen.name}: accessible and no sideways scroll`, async ({ page }) => {
            await serveDrawings(page, language);
            await page.goto(screen.path);
            await expect(page.locator('html')).toHaveAttribute(
              'dir',
              language === 'ar' ? 'rtl' : 'ltr',
            );
            await expect(
              page.getByRole('link', { name: new RegExp(screen.ready) }).first(),
            ).toBeVisible();

            expect(await seriousViolations(page)).toEqual([]);
            const overflow = await page.evaluate(
              () => document.documentElement.scrollWidth - window.innerWidth,
            );
            expect(overflow).toBeLessThanOrEqual(0);
            expect(await outsideTheViewport(page)).toEqual([]);
            expect(await unclippedCards(page)).toEqual([]);
            if (screen.name === 'register') expect(await unevenFilterBottoms(page)).toEqual([]);
            if (screen.name === 'drawing' || screen.name === 'superseded') {
              // A phone draws the sheet only when asked.
              const show = page.getByRole('button', { name: /^(Show the sheet|عرض المخطط)$/ });
              if (size.name === 'phone') await show.click();
              await sheetDrawn(page);
              // The toolbar's own padding, and nothing more.
              expect(await endGap(page)).toBeLessThanOrEqual(9);
              expect(await toolbarRows(page)).toBe(1);
              // A phone has one more: the menu that holds "fit width".
              const icons = size.name === 'phone' ? 5 : 4;
              expect(await toolbarIconSizes(page)).toEqual(Array(icons).fill('20x20'));
              expect(await seriousViolations(page)).toEqual([]);
            }
            if (shots) {
              // A still picture shows no pointer over a control and no focus on one.
              await page.mouse.move(0, 0);
              await page.evaluate(() => {
                (document.activeElement as HTMLElement | null)?.blur();
              });
              // A full-page capture resizes the window for a moment; the sheet must survive it.
              await page.screenshot({
                path: `${shots}/${screen.name}-${language}-${scheme}-${size.name}.png`,
                fullPage: true,
              });
              if (screen.name === 'drawing' || screen.name === 'superseded') await sheetDrawn(page);
            }
          });
        }
      });
    }
  }
}

test('from the register to a drawing and back to the current revision', async ({ page }) => {
  await serveDrawings(page);
  await page.goto(register);
  await page.getByRole('link', { name: 'MT-AR-L05-202' }).click();
  await page.getByRole('link', { name: /C01/ }).click();
  await expect(page.getByRole('alert')).toContainText('Superseded by C02');
  await page.getByRole('link', { name: 'Open C02' }).click();
  await expect(page.getByText('C02 · Current').first()).toBeVisible();
});

test('a scanned code of an old print opens it with the warning not to build from it', async ({
  page,
}) => {
  await serveDrawings(page);
  await page.route('**/api/v1/me/drawing-scans', (route) =>
    route.fulfill({
      json: { projectId: PROJECT.projectId, drawingId: DETAIL.id, revisionId: id('0c201') },
    }),
  );

  await page.goto('/q/AbCdEfGhIjKlMnOpQrStUv');

  await expect(page.getByRole('alert')).toContainText('Superseded by C02');
  await expect(page).toHaveURL(new RegExp(`/drawings/${DETAIL.id}\\?rev=${id('0c201')}$`));
});

test('a scanned code sends a signed-out phone to sign in before anything is asked', async ({
  page,
}) => {
  await fakeServer(page, { signedIn: false });
  const asked: string[] = [];
  page.on('request', (request) => asked.push(new URL(request.url()).pathname));
  const onward = page.waitForRequest((request) =>
    new URL(request.url()).pathname.endsWith('/api/auth/login'),
  );

  await page.goto('/q/AbCdEfGhIjKlMnOpQrStUv');
  const signIn = await onward;

  expect(asked).not.toContain('/api/v1/me/drawing-scans');
  // After signing in the person comes back to the code they scanned.
  expect(new URL(signIn.url()).searchParams.get('return_to')).toBe('/q/AbCdEfGhIjKlMnOpQrStUv');
});

for (const language of ['en', 'ar'] as const) {
  test(`a code that opens nothing says so on a phone (${language})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await serveDrawings(page);
    await page.route('**/api/v1/me/drawing-scans', (route) =>
      route.fulfill({
        status: 404,
        contentType: 'application/problem+json',
        json: { type: 'about:blank', title: 'Not Found', status: 404, code: 'NOT_FOUND' },
      }),
    );
    await page.goto('/q/AbCdEfGhIjKlMnOpQrStUv');
    if (language === 'ar') await switchToArabic(page);

    await expect(
      page.getByRole('heading', {
        name: /This code does not open a drawing|هذا الرمز لا يفتح لك/,
      }),
    ).toBeVisible();
    expect(await outsideTheViewport(page)).toEqual([]);
    expect(await seriousViolations(page)).toEqual([]);
    const folder = process.env['SCREENSHOT_DIR'];
    if (folder) await page.screenshot({ path: `${folder}/scan-none-${language}.png` });
  });
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });

  test('fits the sheet to the width from the menu of the toolbar', async ({ page }) => {
    await serveDrawings(page);
    await page.goto(register);
    await page.getByRole('link', { name: 'MT-AR-L05-202' }).click();
    await page.getByRole('button', { name: 'Show the sheet' }).click();
    await sheetDrawn(page);
    const sheet = page.getByRole('img', { name: /^Sheet of/ });
    const width = () => sheet.evaluate((canvas) => canvas.clientWidth);
    const fitted = await width();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(width).toBeGreaterThan(fitted);

    const menu = page.getByRole('button', { name: 'More' });
    await menu.click();
    await page.getByRole('button', { name: 'Fit width' }).click();

    await expect.poll(width).toBe(fitted);
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
  });
});
