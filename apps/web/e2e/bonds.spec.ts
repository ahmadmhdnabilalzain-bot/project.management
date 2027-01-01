import { expect, test, type Page } from '@playwright/test';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// A bond from the register to its amounts, over a fake API with synthetic records, as the
// contractor and as the consultant. With SCREENSHOT_DIR set, the run also writes the pictures.

const BASE = `/api/v1/projects/${PROJECT.projectId}/bonds`;
const SHOTS = process.env['SCREENSHOT_DIR'];
const id = (tail: string) => `0190c7a1-0000-7000-8000-000000000${tail}`;

function bond(language: 'en' | 'ar', isMoneySide: boolean) {
  return {
    id: id('001'),
    contractId: id('0c1'),
    contractReference: 'MC-2026-01',
    kind: 'performance',
    issuerName: language === 'en' ? 'Harbour National Bank' : 'بنك المرفأ الوطني',
    issuedOn: '2026-01-15',
    expiresOn: '2027-01-21',
    requiredUntil: null,
    status: 'active',
    daysLeft: 20,
    short: true,
    rowVersion: 2,
    extensions: [
      {
        expiresOn: '2027-01-21',
        previousExpiresOn: '2026-12-31',
        reason: language === 'en' ? 'Programme moved' : 'تغيّر البرنامج الزمني',
        recordedOn: '2026-12-01',
      },
    ],
    endReason: null,
    lastWarningOn: '2026-12-22',
    canEdit: isMoneySide,
    canEnd: isMoneySide,
    showsValue: isMoneySide,
  };
}

async function serve(page: Page, language: 'en' | 'ar', isMoneySide: boolean) {
  const record = bond(language, isMoneySide);
  const amountsAsked: string[] = [];
  await fakeServer(page, {
    signedIn: true,
    permissions: ['bond:view'],
    displayName: 'Mariam Haddad',
  });
  await page.route(
    (url) => url.pathname.startsWith(BASE),
    async (route) => {
      const path = new URL(route.request().url()).pathname.slice(BASE.length);
      if (path === '') {
        // The list carries fewer fields than one bond, and the client refuses any beyond them.
        const detailOnly = [
          'extensions',
          'endReason',
          'lastWarningOn',
          'canEdit',
          'canEnd',
          'showsValue',
        ];
        const item = Object.fromEntries(
          Object.entries(record).filter(([key]) => !detailOnly.includes(key)),
        );
        const contractChoices = isMoneySide
          ? [{ id: record.contractId, reference: record.contractReference, title: null }]
          : [];
        return route.fulfill({ json: { items: [item], truncated: false, contractChoices } });
      }
      if (path.endsWith('/value')) {
        amountsAsked.push(path);
        const value = {
          currency: 'AED',
          valueMinor: 840_000_000,
          bondNumber: 'HNB/PG/2026/0412',
          rowVersion: 1,
        };
        return route.fulfill({ json: value });
      }
      return route.fulfill({ json: record });
    },
  );
  return amountsAsked;
}

async function check(page: Page, name: string) {
  expect(await outsideTheViewport(page)).toEqual([]);
  expect(await seriousViolations(page)).toEqual([]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

const register = `/projects/${PROJECT.projectId}/bonds`;

for (const language of ['en', 'ar'] as const) {
  const words = {
    en: { table: 'Bonds', value: 'Value', create: 'Record a bond' },
    ar: { table: 'الضمانات', value: 'القيمة', create: 'تسجيل ضمان' },
  }[language];

  for (const [size, viewport] of [
    ['wide', { width: 1440, height: 900 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    for (const [party, isMoneySide] of [
      ['contractor', true],
      ['consultant', false],
    ] as const) {
      test(`a bond as the ${party}, ${language}, ${size}`, async ({ browser }) => {
        const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
        const page = await context.newPage();
        const amountsAsked = await serve(page, language, isMoneySide);
        await page.goto(register);
        if (language === 'ar') await switchToArabic(page);
        const issuer = bond(language, isMoneySide).issuerName;
        const link = page.getByRole('link', { name: issuer });
        await expect(link).toBeVisible();
        await expect(page.getByRole('button', { name: words.create })).toHaveCount(
          isMoneySide ? 1 : 0,
        );
        await check(page, `bonds-${party}-${language}-${size}`);

        await link.click();
        await expect(page.getByText(issuer).last()).toBeVisible();
        if (isMoneySide) {
          await expect(page.getByRole('region', { name: words.value })).toContainText(
            '8,400,000.00',
          );
        } else {
          await expect(page.getByRole('region', { name: words.value })).toHaveCount(0);
        }
        expect(amountsAsked.length > 0).toBe(isMoneySide);
        await check(page, `bond-${party}-${language}-${size}`);
        await context.close();
      });
    }
  }
}
