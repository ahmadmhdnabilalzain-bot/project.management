import { expect, test, type Page } from '@playwright/test';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// The risk register and one risk, over a fake API with synthetic records. With SCREENSHOT_DIR set,
// the same run also writes the pictures used in the pull request.

const BASE = `/api/v1/projects/${PROJECT.projectId}/risks`;
const SHOTS = process.env['SCREENSHOT_DIR'];
const id = (tail: string) => `0190c7a1-0000-7000-8000-000000000${tail}`;

function risks(language: 'en' | 'ar') {
  const words = (en: string, ar: string) => (language === 'en' ? en : ar);
  const owner = (organisationId: string, organisationName: string, organisationNameAr: string) => ({
    organisationId,
    organisationName,
    organisationNameAr,
  });
  const builder = owner(id('0b1'), 'Ironbark', 'أيرنبارك');
  const engineer = owner(id('0b2'), 'Keystone Site Supervision', 'كيستون للإشراف');
  const mine = {
    id: id('001'),
    riskNo: 1,
    owner: builder,
    own: true,
    title: words(
      'Curtain wall glass may arrive after the level 12 slab is ready',
      'قد يصل زجاج الواجهة بعد جاهزية بلاطة الطابق 12',
    ),
    category: 'procurement',
    probability: 4,
    impact: 4,
    score: 16,
    status: 'open',
    reviewOn: '2027-02-01',
    closedOn: null,
    rowVersion: 2,
    description: words('The production slot is not confirmed.', 'لم يتأكد موعد الإنتاج.'),
    mitigation: words('A second supplier is priced.', 'سُعّر مورد ثان.'),
    closeNote: null,
    sharedWith: [engineer],
    canEdit: true,
    canClose: true,
  };
  const theirs = {
    ...mine,
    id: id('002'),
    owner: engineer,
    own: false,
    title: words(
      'Fire stopping is not yet coordinated with the services',
      'لم يُنسَّق إيقاف الحريق مع الخدمات بعد',
    ),
    category: 'design',
    probability: 3,
    score: 12,
    sharedWith: [],
    canEdit: false,
    canClose: false,
  };
  return [mine, theirs];
}

async function serve(page: Page, language: 'en' | 'ar') {
  const records = risks(language);
  const saved: unknown[] = [];
  await fakeServer(page, {
    signedIn: true,
    permissions: ['risk:view', 'risk:create', 'risk:edit', 'risk:close'],
    displayName: 'Mariam Haddad',
  });
  await page.route(
    (url) => url.pathname.startsWith(BASE),
    async (route) => {
      const path = new URL(route.request().url()).pathname.slice(BASE.length);
      if (route.request().method() !== 'GET') {
        saved.push(route.request().postDataJSON());
        return route.fulfill({ status: 201, json: records[0] });
      }
      if (path === '') {
        const shareableCompanies = [records[1]?.owner];
        // The list carries fewer fields than one risk, and the client refuses any beyond them.
        const detailOnly = [
          'description',
          'mitigation',
          'closeNote',
          'sharedWith',
          'canEdit',
          'canClose',
        ];
        const items = records.map((record) =>
          Object.fromEntries(Object.entries(record).filter(([key]) => !detailOnly.includes(key))),
        );
        return route.fulfill({
          json: { items, truncated: false, canCreate: true, shareableCompanies },
        });
      }
      const [, riskId, rest] = path.split('/');
      const record = records.find((one) => one.id === riskId);
      if (!record) return route.fulfill({ status: 404 });
      if (rest === 'cost') {
        const cost = {
          currency: 'AED',
          costImpactMinor: 42_000_000,
          contingencyMinor: 15_000_000,
          rowVersion: 1,
        };
        return route.fulfill({ json: cost });
      }
      return route.fulfill({ json: record });
    },
  );
  return saved;
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

const register = `/projects/${PROJECT.projectId}/risks`;

for (const language of ['en', 'ar'] as const) {
  const words = {
    en: {
      table: 'Risk register',
      create: 'New risk',
      record: 'Record risk',
      cost: 'Cost',
      risk: /^Risk/,
      category: /Category/,
      probability: /Probability/,
      impact: /^Impact/,
    },
    ar: {
      table: 'سجل المخاطر',
      create: 'مخاطرة جديدة',
      record: 'تسجيل المخاطرة',
      cost: 'التكلفة',
      risk: /^المخاطرة/,
      category: /التصنيف/,
      probability: /الاحتمال/,
      impact: /^الأثر/,
    },
  }[language];

  for (const [size, viewport] of [
    ['wide', { width: 1280, height: 800 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    test(`a risk is read, opened and recorded, ${language}, ${size}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const saved = await serve(page, language);
      await page.goto(register);
      if (language === 'ar') await switchToArabic(page);
      const [mine] = risks(language);
      const link = page.getByRole('link', { name: mine?.title ?? '' });
      await expect(link).toBeVisible();
      expect(await outsideTheViewport(page)).toEqual([]);
      expect(await seriousViolations(page)).toEqual([]);
      await shot(page, `risk-register-${language}-${size}`);

      await link.click();
      await expect(page.getByRole('region', { name: words.cost })).toContainText('420,000.00');
      expect(await outsideTheViewport(page)).toEqual([]);
      expect(await seriousViolations(page)).toEqual([]);
      await shot(page, `risk-page-${language}-${size}`);

      await page.goto(register);
      await page.getByRole('button', { name: words.create }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('textbox', { name: words.risk }).fill('Site access road');
      await dialog.getByRole('combobox', { name: words.category }).selectOption('construction');
      await dialog.getByRole('combobox', { name: words.probability }).selectOption('2');
      await dialog.getByRole('combobox', { name: words.impact }).selectOption('3');
      await shot(page, `risk-new-${language}-${size}`);
      await dialog.getByRole('button', { name: words.record }).click();

      await expect(dialog).toBeHidden();
      expect(saved).toEqual([
        { title: 'Site access road', category: 'construction', probability: 2, impact: 3 },
      ]);
      await context.close();
    });
  }
}
