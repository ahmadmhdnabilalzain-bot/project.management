import { expect, test, type Page } from '@playwright/test';
import { COMPANY_IDS, contracts, dates } from './contract-data';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// The contract register and one contract, over a fake API with synthetic records. With
// SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

const BASE = `/api/v1/projects/${PROJECT.projectId}`;
const SHOTS = process.env['SCREENSHOT_DIR'];

type State = 'full' | 'empty' | 'failing' | 'slow';

async function serve(page: Page, language: 'en' | 'ar', state: State = 'full') {
  const records = state === 'empty' ? [] : contracts(PROJECT.projectId, language);
  await fakeServer(page, {
    signedIn: true,
    permissions: ['contract:view', 'contract:create', 'contract:edit', 'contract:view_value'],
    displayName: 'Mariam Haddad',
  });
  await page.route(
    (url) => url.pathname.startsWith(`${BASE}/contract`),
    async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname.slice(BASE.length);
      if (state === 'slow') return new Promise<void>(() => undefined);
      if (state === 'failing') {
        const problem = { type: 'about:blank', title: 'Failed', status: 500, code: 'INTERNAL' };
        return route.fulfill({
          status: 500,
          contentType: 'application/problem+json',
          json: { ...problem, requestId: 'req-e2e' },
        });
      }
      if (path === '/contract-party-choices') {
        const items = records
          .flatMap((record) => record.parties)
          .map(({ participantId, organisationId, organisationName, organisationNameAr }) => ({
            participantId,
            organisationId,
            organisationName,
            organisationNameAr,
            partyClass: participantId === COMPANY_IDS.lifts ? 'subcontractor' : 'contractor',
            accessMode: 'user',
          }));
        return route.fulfill({ json: { items } });
      }
      if (path === '/contracts') {
        return route.fulfill({ json: { items: records, nextCursor: null } });
      }
      const [, , contractId, rest] = path.split('/');
      const record = records.find((one) => one.id === contractId);
      if (!record) return route.fulfill({ status: 404 });
      if (rest === 'parties') return route.fulfill({ json: { items: record.parties } });
      if (rest === 'dates') return route.fulfill({ json: dates(language) });
      if (rest === 'commercial') {
        const value = {
          currency: 'AED',
          contractSumMinor: 8_400_000_000,
          contractSumAedMinor: 8_400_000_000,
          rowVersion: 1,
        };
        return route.fulfill({ json: value });
      }
      const { parties: _parties, ...header } = record;
      return route.fulfill({ json: header });
    },
  );
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

const register = `/projects/${PROJECT.projectId}/contracts`;

for (const language of ['en', 'ar'] as const) {
  const words = {
    en: {
      table: 'Contract register',
      create: 'New contract',
      parties: 'Parties',
      edit: 'Edit details',
    },
    ar: { table: 'سجل العقود', create: 'عقد جديد', parties: 'أطراف العقد', edit: 'تعديل التفاصيل' },
  }[language];

  for (const [size, viewport] of [
    ['wide', { width: 1280, height: 800 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    test(`the register and a contract are usable and pass axe, ${language}, ${size}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
      const page = await context.newPage();
      await serve(page, language);
      await page.goto(register);
      if (language === 'ar') await switchToArabic(page);
      await expect(page.getByRole('link', { name: 'MT1-CTR-004' })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await shot(page, `register-${language}-${size}`);

      await page.getByRole('link', { name: 'MT1-CTR-001' }).click();
      await expect(page.getByRole('region', { name: words.parties })).toContainText(
        language === 'en' ? 'Keystone' : 'كيستون',
      );
      await expect(page.getByText('84,000,000.00')).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await shot(page, `contract-${language}-${size}`);

      await context.close();
    });
  }

  test(`the other states of the register, ${language}`, async ({ browser }) => {
    for (const state of ['empty', 'failing', 'slow'] as const) {
      const context = await browser.newContext({ deviceScaleFactor: 2 });
      const page = await context.newPage();
      await serve(page, language, state);
      await page.goto(register);
      if (language === 'ar') await switchToArabic(page);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      if (state === 'failing')
        await expect(page.getByRole('alert')).toBeVisible({ timeout: 15_000 });
      if (state === 'empty') await expect(page.getByRole('heading', { level: 2 })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      await shot(page, `register-${state}-${language}`);
      await context.close();
    }
  });

  test(`the create dialog opens with the keyboard and gives focus back, ${language}`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ deviceScaleFactor: 2 });
    const page = await context.newPage();
    await serve(page, language);
    await page.goto(register);
    if (language === 'ar') await switchToArabic(page);
    const create = page.getByRole('button', { name: words.create });
    await create.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('combobox').first()).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await shot(page, `create-${language}`);
    await page.keyboard.press('Escape');
    await expect(create).toBeFocused();
    await context.close();
  });
}
