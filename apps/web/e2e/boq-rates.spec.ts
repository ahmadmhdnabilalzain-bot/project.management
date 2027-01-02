import { expect, test, type Page } from '@playwright/test';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// Building the rate of an item from its components, over a fake API with synthetic records. With
// SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

const BASE = `/api/v1/projects/${PROJECT.projectId}/boq-bills`;
const SHOTS = process.env['SCREENSHOT_DIR'];
const BILL = '0190c7a1-0000-7000-8000-00000000b001';
const ITEM = '0190c7a1-0000-7000-8000-00000000c001';
const PAGE = `/projects/${PROJECT.projectId}/boq/${BILL}`;

const SUMMARY = {
  id: BILL,
  title: 'Substructure and frame',
  contractId: null,
  revisionNo: 1,
  status: 'draft',
  itemCount: 1,
};
const ROW = {
  id: ITEM,
  sectionId: null,
  sortNo: 1,
  itemNo: 'A.1',
  descriptionEn: 'Blinding concrete',
  descriptionAr: 'خرسانة نظافة',
  unit: 'm³',
  quantity: '10',
  kind: 'measured',
  rowVersion: 1,
};

/** The server computes the rate; this one answers 330.75 for whatever is saved. */
const BUILT = 33_075;

async function serve(page: Page) {
  const kept = { components: [] as unknown[], version: null as number | null, isUsed: false };
  const buildUp = () => ({
    itemId: ITEM,
    currency: 'AED',
    components: kept.components,
    rateMinor: kept.components.length > 0 ? BUILT : 0,
    rowVersion: kept.version,
    isUsed: kept.isUsed,
  });
  const price = () => ({
    itemId: ITEM,
    currency: 'AED',
    rateMinor: BUILT,
    lumpSumMinor: null,
    amountMinor: BUILT * 10,
    fromBuildUp: true,
    rowVersion: 1,
    agreed: null,
  });
  await fakeServer(page, {
    signedIn: true,
    permissions: ['boq:view', 'boq:edit', 'boq:view_price', 'boq:edit_price'],
    displayName: 'Mariam Haddad',
  });
  await page.route(
    (url) => url.pathname.startsWith(BASE),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(BASE.length);
      if (path.endsWith('/build-up/rate')) {
        kept.isUsed = true;
        return route.fulfill({ json: price() });
      }
      if (path.endsWith('/build-up')) {
        if (request.method() === 'PUT') {
          kept.components = (request.postDataJSON() as { components: unknown[] }).components;
          kept.version = (kept.version ?? 0) + 1;
        }
        return route.fulfill({ json: buildUp() });
      }
      if (path.endsWith('/items'))
        return route.fulfill({ json: { items: [ROW], nextAfter: null } });
      if (path.endsWith('/prices')) {
        return route.fulfill({
          json: {
            prices: kept.isUsed ? [price()] : [],
            totalMinor: kept.isUsed ? String(BUILT * 10) : '0',
            currency: 'AED',
            basis: 'working',
            agreedTotalMinor: null,
          },
        });
      }
      if (path.endsWith('/measured')) return route.fulfill({ json: { items: [] } });
      if (path.endsWith('/comments')) return route.fulfill({ json: { comments: [] } });
      return route.fulfill({
        json: {
          ...SUMMARY,
          sections: [],
          actions: ['edit', 'view_price', 'edit_price'],
          openStep: null,
          returned: null,
        },
      });
    },
  );
  return kept;
}

const WORDS = {
  en: {
    open: 'Rate build-up of item A.1',
    add: 'Add component',
    name: 'Name',
    unit: 'Unit',
    quantity: 'Quantity for one unit of the item',
    cost: 'Unit cost in AED',
    wastage: 'Wastage %',
    save: 'Save',
    use: 'Use this rate',
    mark: 'From build-up',
    fault: 'Enter a quantity above zero',
  },
  ar: {
    open: 'تحليل سعر البند A.1',
    add: 'إضافة مكوّن',
    name: 'الاسم',
    unit: 'الوحدة',
    quantity: 'الكمية لوحدة واحدة من البند',
    cost: 'تكلفة الوحدة بالدرهم',
    wastage: 'نسبة الهالك %',
    save: 'حفظ',
    use: 'استخدام هذا السعر',
    mark: 'من تحليل السعر',
    fault: 'أدخل كمية أكبر من صفر',
  },
} as const;

for (const language of ['en', 'ar'] as const) {
  const words = WORDS[language];
  for (const [size, viewport] of [
    ['wide', { width: 1440, height: 900 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    test(`a rate is built, saved and used, ${language}, ${size}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
      const page = await context.newPage();
      const kept = await serve(page);
      await page.goto(PAGE);
      if (language === 'ar') await switchToArabic(page);
      await page.getByRole('button', { name: words.open }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('button', { name: words.use })).toBeDisabled();

      await dialog.getByRole('button', { name: words.add }).click();
      await dialog.getByRole('button', { name: words.save, exact: true }).click();
      await expect(dialog.getByText(words.fault)).toBeVisible();
      expect(kept.version).toBeNull();

      await dialog.getByRole('textbox', { name: words.name }).fill('Ready-mix C20');
      await dialog.getByRole('textbox', { name: words.unit, exact: true }).fill('m³');
      await dialog.getByRole('textbox', { name: words.quantity }).fill('1.05');
      await dialog.getByRole('textbox', { name: words.cost }).fill('300');
      await dialog.getByRole('textbox', { name: words.wastage }).fill('5');
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await dialog.getByRole('button', { name: words.save, exact: true }).click();

      await expect(dialog.getByText('330.75')).toBeVisible();
      expect(kept.components).toEqual([
        {
          kind: 'material',
          name: 'Ready-mix C20',
          unit: 'm³',
          quantity: '1.05',
          unitCostMinor: 30_000,
          upliftBp: 500,
        },
      ]);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/boq-rates-${language}-${size}.png` });
      await dialog.getByRole('button', { name: words.use }).click();

      await expect(dialog).toBeHidden();
      await expect(page.getByText(words.mark)).toBeVisible();
      expect(await outsideTheViewport(page)).toEqual([]);
      await context.close();
    });
  }
}
