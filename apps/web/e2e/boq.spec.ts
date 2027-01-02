import { expect, test, type Page } from '@playwright/test';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// The register of bills and one priced bill, over a fake API with synthetic records. With
// SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

const BASE = `/api/v1/projects/${PROJECT.projectId}/boq-bills`;
const SHOTS = process.env['SCREENSHOT_DIR'];
const BILL = '0190c7a1-0000-7000-8000-00000000b001';
const SECTION = '0190c7a1-0000-7000-8000-00000000b002';
const item = (n: number) => `0190c7a1-0000-7000-8000-00000000c00${String(n)}`;

const SUMMARY = {
  id: BILL,
  title: 'Substructure and frame',
  contractId: null,
  revisionNo: 1,
  status: 'draft',
  itemCount: 2,
};

const ITEMS = [
  {
    id: item(1),
    sectionId: SECTION,
    sortNo: 1,
    itemNo: 'A.1',
    descriptionEn: 'Blinding concrete under footings, grade C20',
    descriptionAr: 'خرسانة نظافة تحت القواعد، رتبة C20',
    unit: 'm³',
    quantity: '125.5',
    kind: 'measured',
    rowVersion: 1,
  },
  {
    id: item(2),
    sectionId: SECTION,
    sortNo: 2,
    itemNo: 'A.2',
    descriptionEn: 'Dewatering for the basement',
    descriptionAr: 'نزح المياه للقبو',
    unit: 'sum',
    quantity: '1',
    kind: 'lump_sum',
    rowVersion: 1,
  },
];

const PRICES = {
  prices: [
    {
      itemId: item(1),
      currency: 'AED',
      rateMinor: 38_500,
      lumpSumMinor: null,
      amountMinor: 4_831_750,
      fromBuildUp: false,
      rowVersion: 1,
      agreed: { rateMinor: 40_000, lumpSumMinor: null, amountMinor: 5_020_000 },
    },
  ],
  totalMinor: '4831750',
  currency: 'AED',
  basis: 'working',
  agreedTotalMinor: '5020000',
};

async function serve(page: Page) {
  await fakeServer(page, {
    signedIn: true,
    permissions: ['boq:view', 'boq:create', 'boq:edit', 'boq:view_price', 'boq:edit_price'],
    displayName: 'Mariam Haddad',
  });
  await page.route(
    (url) => url.pathname.startsWith(BASE),
    async (route) => {
      const path = new URL(route.request().url()).pathname.slice(BASE.length);
      if (route.request().method() === 'POST' && path.endsWith('/import')) {
        return route.fulfill({
          status: 422,
          contentType: 'application/problem+json',
          json: {
            type: 'about:blank',
            title: 'Refused',
            status: 422,
            code: 'BOQ_IMPORT_REFUSED',
            requestId: 'req-e2e',
            errors: [{ path: 'rows.253.quantity', message: 'QUANTITY_INVALID' }],
          },
        });
      }
      if (path === '') {
        return route.fulfill({ json: { items: [SUMMARY], truncated: false, canCreate: true } });
      }
      if (path.endsWith('/items')) {
        return route.fulfill({ json: { items: ITEMS, nextAfter: null } });
      }
      if (path.endsWith('/prices')) return route.fulfill({ json: PRICES });
      if (path.endsWith('/measured')) return route.fulfill({ json: { items: [] } });
      if (path.endsWith('/comments')) return route.fulfill({ json: { comments: [] } });
      return route.fulfill({
        json: {
          ...SUMMARY,
          sections: [{ id: SECTION, parentId: null, code: 'A', title: 'Concrete works' }],
          actions: ['edit', 'import', 'view_price', 'edit_price'],
          openStep: null,
          returned: {
            outcome: 'revise_and_resubmit',
            by: 'consultant',
            reason: 'Check the quantities of the footings.',
          },
        },
      });
    },
  );
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

const WORDS = {
  en: {
    description: 'Blinding concrete',
    load: 'Load quantities',
    send: 'Load',
    row: 'Row 253: Quantity',
    price: 'Price of item A.2',
    asSent: 'Total as sent',
  },
  ar: {
    description: 'خرسانة نظافة',
    load: 'تحميل الكميات',
    send: 'تحميل',
    row: 'الصف 253: الكمية',
    price: 'سعر البند A.2',
    asSent: 'الإجمالي كما أُرسل',
  },
} as const;

for (const language of ['en', 'ar'] as const) {
  const words = WORDS[language];
  for (const [size, viewport] of [
    ['wide', { width: 1280, height: 800 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    test(`a bill is listed, read and loaded from a file, ${language}, ${size}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
      const page = await context.newPage();
      await serve(page);
      await page.goto(`/projects/${PROJECT.projectId}/boq`);
      if (language === 'ar') await switchToArabic(page);
      await expect(page.getByRole('link', { name: SUMMARY.title })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await shot(page, `boq-register-${language}-${size}`);

      await page.getByRole('link', { name: SUMMARY.title }).click();
      await expect(page.getByText(words.description)).toBeVisible();
      await expect(page.getByText('48,317.50').first()).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await expect(page.getByText('Check the quantities of the footings.')).toBeVisible();
      await expect(page.getByText(words.asSent).first()).toBeVisible();
      await shot(page, `boq-bill-${language}-${size}`);

      await page.getByRole('button', { name: words.price }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      await page.keyboard.press('Escape');

      await page.getByRole('button', { name: words.load }).click();
      const dialog = page.getByRole('dialog');
      await dialog.locator('input[type=file]').setInputFiles({
        name: 'quantities.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('Item No,Description,Unit,Qty\n1,Wall,m2,twelve\n'),
      });
      await dialog.getByRole('button', { name: words.send, exact: true }).click();
      await expect(dialog.getByText(words.row)).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await shot(page, `boq-import-refused-${language}-${size}`);
      await context.close();
    });
  }
}
