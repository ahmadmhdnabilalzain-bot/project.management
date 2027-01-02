import type { DrawingNoteLayer, MarkupDocument } from '@pm/contracts';
import { expect, test, type Page, type Route } from '@playwright/test';
import { DETAIL, ISSUED, id, sheetPdf } from './drawing-data';
import {
  COMPANY,
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// The story of a note, over a fake API with synthetic data: a colleague's company has shared a
// note, the person draws their own, it is saved, and they share it. With SCREENSHOT_DIR set, the
// run also writes the pictures.

const SHEET_URL = '/e2e-sheet.pdf';
const DRAWING = `/projects/${PROJECT.projectId}/document-control/drawings/${DETAIL.id}`;
const shots = process.env['SCREENSHOT_DIR'];
let sheet: Buffer;

test.beforeAll(async ({ browser }) => {
  sheet = await sheetPdf(browser, ISSUED);
});

const layer = (changes: Partial<DrawingNoteLayer>): DrawingNoteLayer => ({
  layerId: id('0f101'),
  state: 'draft',
  mine: true,
  organisationId: COMPANY.organisationId,
  organisationName: 'Ironbark Build',
  organisationNameAr: 'أيرون بارك للمقاولات',
  colour: 'markup-1',
  rowVersion: 1,
  savedAt: '2027-01-01T06:00:00.000Z',
  document: { schema: 1, annotations: [] },
  ...changes,
});

const THEIRS = layer({
  layerId: id('0f201'),
  state: 'sealed',
  mine: false,
  organisationId: id('0a002'),
  organisationName: 'Alder Consultants',
  organisationNameAr: 'ألدر للاستشارات',
  colour: 'markup-2',
  document: {
    schema: 1,
    annotations: [
      {
        page: 1,
        kind: 'rectangle',
        geometry: { rect: [100_000, 100_000, 200_000, 100_000] },
      },
    ],
  },
});

async function serve(page: Page) {
  const layers: DrawingNoteLayer[] = [THEIRS];
  await fakeServer(page, {
    signedIn: true,
    permissions: ['drawing:view', 'drawing_note:create'],
  });
  await page.route(
    (url) => url.pathname === SHEET_URL,
    (route) => route.fulfill({ contentType: 'application/pdf', body: sheet }),
  );
  const own = () => layers.find((entry) => entry.mine && entry.state === 'draft');
  const answer = (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/file')) {
      return route.fulfill({
        json: {
          url: `${url.origin}${SHEET_URL}`,
          expiresAt: '2027-01-01T12:00:00.000Z',
          filename: 'MT-AR-L05-202.pdf',
          contentType: 'application/pdf',
        },
      });
    }
    if (url.pathname.endsWith('/share')) {
      const mine = own();
      if (!mine) return route.fulfill({ status: 409 });
      const copy = layer({ ...mine, layerId: id('0f301'), state: 'sealed' });
      layers.splice(layers.indexOf(mine), 1, copy);
      return route.fulfill({ status: 201, json: copy });
    }
    if (url.pathname.includes('/notes')) {
      if (request.method() === 'GET') {
        return route.fulfill({
          json: {
            revisionId: url.pathname.split('/revisions/')[1]?.split('/')[0],
            canvasFileId: id('0f001'),
            editable: true,
            myDraftLayerId: own()?.layerId ?? null,
            data: layers,
          },
        });
      }
      const mine = own();
      const saved = layer({
        rowVersion: (mine?.rowVersion ?? 0) + 1,
        document: request.postDataJSON() as MarkupDocument,
      });
      if (mine) layers.splice(layers.indexOf(mine), 1, saved);
      else layers.push(saved);
      return route.fulfill({ json: saved });
    }
    return route.fulfill({ json: DETAIL });
  };
  await page.route(
    (url) =>
      url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/`) &&
      /\/drawings(\/|$)/.test(url.pathname),
    answer,
  );
  return layers;
}

/** A phone draws the sheet only when asked. */
async function openSheet(page: Page) {
  await page.goto(DRAWING);
  const show = page.getByRole('button', { name: /^(Show the sheet|عرض المخطط)$/ });
  const canvas = page.getByRole('img', { name: /^(Sheet of|مخطط)/ });
  await expect(show.or(canvas).first()).toBeVisible();
  if (await show.isVisible()) await show.click();
  await expect(canvas).toBeVisible();
}

const picture = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/notes-${name}.png`, fullPage: true });
};

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

const saveState = (page: Page) => page.getByTestId('save-state');

// The list of revisions is where the person is: choosing there must not take the page from under
// their keyboard.
test('choosing another revision by the keyboard leaves the focus on it', async ({ page }) => {
  await serve(page);
  await openSheet(page);
  const other = page.getByRole('link', { name: new RegExp(`^${DETAIL.revisions[1]?.code ?? ''}`) });

  await other.focus();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(new RegExp(`rev=${DETAIL.revisions[1]?.id ?? ''}`));
  await expect(page.getByRole('toolbar', { name: 'Drawing tools' })).toBeVisible();
  await expect(other).toBeFocused();
});

for (const size of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const) {
  test.describe(`a note on a ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('is drawn by dragging, saved, and shared when the person says so', async ({ page }) => {
      const layers = await serve(page);
      await openSheet(page);
      const toolbar = page.getByRole('toolbar', { name: 'Drawing tools' });
      await expect(toolbar).toBeVisible();

      // On a narrow bar some tools are under "more": the key chooses on every width.
      await page.getByRole('region', { name: /^Sheet of/ }).focus();
      await page.keyboard.press('r');
      const surface = page.getByTestId('mark-surface');
      await surface.scrollIntoViewIfNeeded();
      const box = await surface.boundingBox();
      if (!box) throw new Error('no sheet to draw on');
      await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.4);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, { steps: 4 });
      await page.mouse.up();
      await expect(saveState(page)).toHaveAttribute('data-state', 'saved');
      expect(layers).toHaveLength(2);
      await picture(page, `${size.name}-drawn`);

      expect(await seriousViolations(page)).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      expect(await outsideTheViewport(page)).toEqual([]);

      await page.getByRole('button', { name: 'Share', exact: true }).click();
      await expect(page.getByRole('dialog')).toContainText('never be changed or removed');
      await page.getByRole('button', { name: 'Share for good' }).click();
      await expect(page.getByRole('button', { name: 'Share', exact: true })).toBeHidden();
      expect(layers.every((entry) => entry.state === 'sealed')).toBe(true);

      await switchToArabic(page);
      await expect(page.getByRole('heading', { name: 'الملاحظات' })).toBeVisible();
      await expect(page.getByText('ألدر للاستشارات').first()).toBeVisible();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      expect(await outsideTheViewport(page)).toEqual([]);
      await picture(page, `${size.name}-arabic`);
    });
  });
}
