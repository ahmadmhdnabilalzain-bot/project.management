import type { BoqMeasurement, CreateBoqMeasurement, PutBoqScale } from '@pm/contracts';
import { expect, test, type Page } from '@playwright/test';
import { DETAIL, ISSUED, id, sheetPdf } from './drawing-data';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// A room measured on a sheet and taken into its bill, over a fake API with synthetic data. The
// server's arithmetic is proven in its own tests; here the screens send what was drawn and show
// what comes back. With SCREENSHOT_DIR set, the run also writes the pictures.

const SHEET_URL = '/e2e-sheet.pdf';
const REVISION = DETAIL.revisions[0]?.id ?? '';
const MEASURE = `/projects/${PROJECT.projectId}/boq/measure/${DETAIL.id}/${REVISION}`;
const BILL = id('0b101');
const ITEM = id('0b102');
const SIZE = { width: 2384, height: 1684 };
const shots = process.env['SCREENSHOT_DIR'];
let sheet: Buffer;

test.beforeAll(async ({ browser }) => {
  sheet = await sheetPdf(browser, ISSUED);
});

const SUMMARY = {
  id: BILL,
  title: 'Finishes',
  contractId: null,
  revisionNo: 1,
  status: 'draft',
  itemCount: 1,
};
const ITEM_ROW = {
  id: ITEM,
  sectionId: null,
  sortNo: 1,
  itemNo: 'F.1',
  descriptionEn: 'Floor tiling, level 5',
  descriptionAr: 'تبليط الأرضيات، المستوى 5',
  unit: 'm2',
  quantity: '1',
  kind: 'measured',
  rowVersion: 1,
};

const scaleView = (scale: PutBoqScale | undefined) =>
  scale
    ? {
        method: scale.method,
        points: scale.method === 'points' ? scale.points : null,
        distanceMm: scale.method === 'points' ? scale.distanceMm : null,
        ratio: scale.method === 'ratio' ? scale.ratio : null,
        mmPerPoint: 10,
        rowVersion: 1,
      }
    : null;

async function serve(page: Page) {
  const kept = {
    scale: undefined as PutBoqScale | undefined,
    measurements: [] as BoqMeasurement[],
    quantity: ITEM_ROW.quantity,
    isSuperseded: false,
  };
  await fakeServer(page, {
    signedIn: true,
    permissions: ['drawing:view', 'boq:view', 'boq:edit'],
  });
  await page.route(
    (url) => url.pathname === SHEET_URL,
    (route) => route.fulfill({ contentType: 'application/pdf', body: sheet }),
  );
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/`),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const method = request.method();
      if (path.includes('/boq-measure/')) {
        if (method === 'PUT' && path.endsWith('/scale')) {
          kept.scale = request.postDataJSON() as PutBoqScale;
          return route.fulfill({ json: scaleView(kept.scale) });
        }
        if (method === 'POST') {
          const body = request.postDataJSON() as CreateBoqMeasurement;
          kept.measurements.push({
            id: id('0b103'),
            page: body.page,
            kind: body.kind,
            points: body.points,
            multiplier: body.multiplier,
            isDeduction: body.isDeduction,
            label: body.label,
            value: '42.5000',
            unit: 'm2',
            item: body.link && { ...body.link, itemNo: ITEM_ROW.itemNo },
            rowVersion: 1,
          });
          return route.fulfill({ status: 201, json: kept.measurements[0] });
        }
        return route.fulfill({
          json: {
            page: 1,
            size: SIZE,
            scale: scaleView(kept.scale),
            measurements: kept.measurements,
            isSuperseded: kept.isSuperseded,
            mayMeasure: true,
          },
        });
      }
      if (path.includes('/boq-bills')) {
        if (path.endsWith('/measured-quantity')) {
          kept.quantity = '42.5';
          return route.fulfill({ json: { quantity: kept.quantity, rowVersion: 2 } });
        }
        if (path.endsWith('/measured')) {
          return route.fulfill({
            json: {
              items: [
                {
                  itemId: ITEM,
                  measurements: 1,
                  total: '42.5000',
                  sources: [
                    {
                      drawingId: DETAIL.id,
                      revisionId: REVISION,
                      number: 'MT-AR-L05-202',
                      revisionCode: 'C02',
                      isSuperseded: true,
                    },
                  ],
                },
              ],
            },
          });
        }
        if (path.endsWith('/boq-bills')) {
          return route.fulfill({ json: { items: [SUMMARY], truncated: false, canCreate: true } });
        }
        if (path.endsWith('/items')) {
          return route.fulfill({
            json: { items: [{ ...ITEM_ROW, quantity: kept.quantity }], nextAfter: null },
          });
        }
        if (path.endsWith('/comments')) return route.fulfill({ json: { comments: [] } });
        return route.fulfill({
          json: { ...SUMMARY, sections: [], actions: ['edit'], openStep: null, returned: null },
        });
      }
      if (path.endsWith('/file')) {
        return route.fulfill({
          json: {
            url: `${url.origin}${SHEET_URL}`,
            expiresAt: '2027-01-01T12:00:00.000Z',
            filename: 'MT-AR-L05-202.pdf',
            contentType: 'application/pdf',
          },
        });
      }
      if (path.includes('/drawings/')) return route.fulfill({ json: DETAIL });
      return route.fallback();
    },
  );
  return kept;
}

/** A phone draws the sheet only when asked. */
async function openSheet(page: Page) {
  await page.goto(MEASURE);
  const show = page.getByRole('button', { name: /^(Show the sheet|عرض المخطط)$/ });
  const canvas = page.getByRole('img', { name: /^(Sheet of|مخطط)/ });
  await expect(show.or(canvas).first()).toBeVisible();
  if (await show.isVisible()) await show.click();
  await expect(canvas).toBeVisible();
}

async function tap(page: Page, x: number, y: number) {
  const surface = page.getByTestId('measure-placing');
  const box = await surface.boundingBox();
  if (!box) throw new Error('no sheet to tap');
  await surface.click({ position: { x: box.width * x, y: box.height * y } });
}

const picture = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/boq-measure-${name}.png`, fullPage: true });
};

for (const size of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const) {
  test.describe(`measuring on a ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('sets the scale, measures a room for an item and takes it into the bill', async ({
      page,
    }) => {
      const kept = await serve(page);
      await openSheet(page);

      await page.getByRole('button', { name: 'Set scale' }).click();
      await tap(page, 0.2, 0.3);
      await tap(page, 0.6, 0.3);
      await page.getByRole('button', { name: 'Finish' }).click();
      await page.getByRole('textbox', { name: /Real distance/ }).fill('8.5');
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText('Scale set from a distance of 8.5 m').first()).toBeVisible();
      const scale = kept.scale;
      expect(scale).toMatchObject({ method: 'points', distanceMm: 8500 });
      if (scale?.method !== 'points') throw new Error('no two points');
      expect(scale.points[0].x).toBeCloseTo(SIZE.width * 0.2, -1);
      expect(scale.points[1].x).toBeCloseTo(SIZE.width * 0.6, -1);

      await page.getByRole('button', { name: 'Area', exact: true }).click();
      await tap(page, 0.1, 0.2);
      await tap(page, 0.4, 0.2);
      await tap(page, 0.4, 0.5);
      await picture(page, `${size.name}-drawing`);
      await page.getByRole('button', { name: 'Finish' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('textbox', { name: 'Name' }).fill('Lobby floor');
      await dialog.getByRole('combobox', { name: 'Bill' }).selectOption(BILL);
      await dialog.getByRole('combobox', { name: 'Item' }).selectOption(ITEM);
      expect(await seriousViolations(page)).toEqual([]);
      await dialog.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText('42.5 m²').first()).toBeVisible();
      expect(kept.measurements[0]).toMatchObject({
        kind: 'area',
        label: 'Lobby floor',
        item: { billId: BILL, itemId: ITEM },
      });
      expect(kept.measurements[0]?.points).toHaveLength(3);
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await picture(page, `${size.name}-measured`);

      await switchToArabic(page);
      await expect(page.getByText('القياسات في الصفحة 1').first()).toBeVisible();
      expect(await outsideTheViewport(page)).toEqual([]);
      await picture(page, `${size.name}-arabic`);

      await page.goto(`/projects/${PROJECT.projectId}/boq/${BILL}`);
      await expect(page.getByText('ملغاة بمراجعة أحدث').first()).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await picture(page, `${size.name}-bill-arabic`);
      await page.getByRole('button', { name: 'اعتماد الكمية المقاسة للبند F.1' }).click();
      await expect(page.getByText('42.5', { exact: true }).first()).toBeVisible();
      expect(kept.quantity).toBe('42.5');
    });
  });
}

test.describe('a newer revision', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('is said on a phone before the sheet is opened', async ({ page }) => {
    const kept = await serve(page);
    kept.isSuperseded = true;
    await page.goto(MEASURE);
    await expect(page.getByRole('button', { name: 'Show the sheet' })).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('A newer revision');
  });
});

test('measures a length with the keyboard alone', async ({ page }) => {
  const kept = await serve(page);
  kept.scale = { page: 1, method: 'ratio', ratio: 50 };
  await openSheet(page);
  await page.getByRole('button', { name: 'Length' }).click();
  // The sheet has taken the keys.
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Finish' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Skirting');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Skirting').first()).toBeVisible();
  const points = kept.measurements[0]?.points ?? [];
  expect(points).toHaveLength(2);
  expect(Number(points[1]?.x) - Number(points[0]?.x)).toBeCloseTo(SIZE.width * 0.02, 0);
});
