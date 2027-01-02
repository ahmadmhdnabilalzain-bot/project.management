import { expect, test, type Page } from '@playwright/test';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// The budget of the reader's company, over a fake API with synthetic records. With SCREENSHOT_DIR
// set, the same run also writes the pictures used in the pull request.

const BASE = `/api/v1/projects/${PROJECT.projectId}/budget`;
const SHOTS = process.env['SCREENSHOT_DIR'];
const id = (tail: string) => `0190c7a1-0000-7000-8000-000000000${tail}`;

function budget(language: 'en' | 'ar') {
  const words = (en: string, ar: string) => (language === 'en' ? en : ar);
  const lifts = {
    contractId: id('0c1'),
    reference: 'CTR-TWR-0007',
    title: words('Passenger lifts subcontract', 'عقد المصاعد من الباطن'),
  };
  const code = (tail: string, number: string, name: string) => ({
    id: id(tail),
    code: number,
    name,
    rowVersion: 3,
  });
  return {
    currency: 'AED',
    items: [
      {
        ...code('001', '03.10', words('Substructure concrete', 'خرسانة الأساسات')),
        budgetMinor: 980_000_000,
        forecastMinor: 1_015_000_000,
        committedMinor: 0,
        toCompleteMinor: 1_015_000_000,
        allocations: [],
      },
      {
        ...code('002', '14.20', words('Passenger lifts', 'المصاعد')),
        budgetMinor: 700_000_000,
        forecastMinor: null,
        committedMinor: 680_000_000,
        toCompleteMinor: null,
        allocations: [{ ...lifts, amountMinor: 680_000_000 }],
      },
    ],
    totals: {
      budgetMinor: 1_680_000_000,
      committedMinor: 680_000_000,
      forecastMinor: 1_015_000_000,
      codesWithoutForecast: 1,
    },
    canEdit: true,
    contractChoices: [lifts],
  };
}

async function serve(page: Page, language: 'en' | 'ar') {
  const saved: unknown[] = [];
  await fakeServer(page, {
    signedIn: true,
    permissions: ['budget:view', 'budget:edit'],
    displayName: 'Mariam Haddad',
  });
  await page.route(
    (url) => url.pathname.startsWith(BASE),
    async (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({ json: budget(language) });
      }
      saved.push(route.request().postDataJSON());
      return route.request().method() === 'POST'
        ? route.fulfill({ status: 201, json: { id: id('003') } })
        : route.fulfill({ status: 204 });
    },
  );
  return saved;
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

for (const language of ['en', 'ar'] as const) {
  const words = {
    en: {
      create: 'New cost code',
      record: 'Record',
      save: 'Save',
      code: /^Cost code/,
      name: /^Cost code and name|^Name/,
      budget: /^Budget in AED/,
      commit: 'Commitments on 03.10',
      contract: /CTR-TWR-0007/,
    },
    ar: {
      create: 'رمز تكلفة جديد',
      record: 'تسجيل',
      save: 'حفظ',
      code: /^رمز التكلفة/,
      name: /^رمز التكلفة والاسم/,
      budget: /^الميزانية بعملة AED/,
      commit: 'الالتزامات على 03.10',
      contract: /CTR-TWR-0007/,
    },
  }[language];

  for (const [size, viewport] of [
    ['wide', { width: 1280, height: 800 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    test(`a budget is read, added to and committed, ${language}, ${size}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const saved = await serve(page, language);
      await page.goto(`/projects/${PROJECT.projectId}/budget`);
      if (language === 'ar') await switchToArabic(page);
      await expect(page.getByText('CTR-TWR-0007').first()).toBeVisible();
      await expect(page.getByText(/10,150,000\.00/).first()).toBeVisible();
      expect(await outsideTheViewport(page)).toEqual([]);
      expect(await seriousViolations(page)).toEqual([]);
      await shot(page, `budget-${language}-${size}`);

      await page.getByRole('button', { name: words.create }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('textbox').nth(0).fill('09.20');
      await dialog.getByRole('textbox').nth(1).fill('Ceilings');
      await dialog.getByRole('textbox', { name: words.budget }).fill('5,000,000');
      await shot(page, `budget-new-${language}-${size}`);
      await dialog.getByRole('button', { name: words.record }).click();
      await expect(dialog).toBeHidden();

      await page.getByRole('button', { name: words.commit }).click();
      await dialog.getByRole('textbox', { name: words.contract }).fill('1200.50');
      await shot(page, `budget-commitments-${language}-${size}`);
      await dialog.getByRole('button', { name: words.save }).click();
      await expect(dialog).toBeHidden();

      expect(saved).toEqual([
        { code: '09.20', name: 'Ceilings', budgetMinor: 500_000_000, currency: 'AED' },
        { allocations: [{ contractId: id('0c1'), amountMinor: 120_050 }] },
      ]);
      await context.close();
    });
  }
}
