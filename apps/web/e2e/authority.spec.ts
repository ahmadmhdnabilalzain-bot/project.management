import { expect, test, type Page } from '@playwright/test';
import {
  AMOUNT,
  AUTHORITY_CHOICES,
  GATES,
  penalty,
  requirement,
  visit,
} from '../src/test/fake-authority';
import { fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// The register, one requirement and one visit with its fine, over a fake API with synthetic
// records. With SCREENSHOT_DIR set, the same run writes the pictures.

async function serve(page: Page, { readsAmount }: { readsAmount: boolean }) {
  await page.clock.setFixedTime('2026-12-23T06:00:00.000Z');
  await fakeServer(page, { signedIn: true, permissions: ['noc:view'] });
  const at = `/api/v1/projects/${PROJECT.projectId}/`;
  const answers: readonly [RegExp, unknown][] = [
    [/^authority-choices$/, AUTHORITY_CHOICES],
    [/^authority-requirements$/, { items: [requirement()], mayRefresh: true }],
    [/^authority-requirements\/[^/]+$/, requirement()],
    [/^stage-gates$/, GATES],
    [/^authority-inspections$/, { items: [visit()], mayCreate: true, nextCursor: null }],
    [
      /^authority-inspections\/[^/]+\/penalties$/,
      { items: [penalty({ readAmount: readsAmount })], mayCreate: true },
    ],
    [/^authority-inspections\/[^/]+$/, visit()],
    [/^authority-penalties\/[^/]+\/amount$/, AMOUNT],
  ];
  await page.route(
    (url) => url.pathname.startsWith(at),
    (route) => {
      const path = new URL(route.request().url()).pathname.slice(at.length);
      const found = answers.find(([pattern]) => pattern.test(path));
      return found ? route.fulfill({ json: found[1] }) : route.fallback();
    },
  );
}

const shots = process.env['SCREENSHOT_DIR'];

async function expectSound(page: Page, name: string) {
  expect(await seriousViolations(page)).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(await outsideTheViewport(page)).toEqual([]);
  if (!shots) return;
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

const register = `/projects/${PROJECT.projectId}/authorities`;

for (const language of ['en', 'ar'] as const) {
  for (const [width, height] of [
    [390, 844],
    [834, 1112],
    [1440, 900],
  ] as const) {
    test.describe(`${language}, ${width}`, () => {
      test.use({ viewport: { width, height }, locale: language, deviceScaleFactor: 2 });
      const rtl = language === 'ar' ? 'rtl' : 'ltr';

      test('the register and a requirement read well', async ({ page }) => {
        await serve(page, { readsAmount: false });
        await page.goto(register);
        await expect(page.locator('html')).toHaveAttribute('dir', rtl);
        const link = page.getByRole('link', { name: /Building permit|رخصة البناء/ });
        await expect(link).toBeVisible();
        await expectSound(page, `authority-register-${language}-${width}`);
        await link.click();
        await expect(page.getByRole('link', { name: 'Demo building code' })).toBeVisible();
        await expectSound(page, `authority-requirement-${language}-${width}`);
      });

      test('a visit shows its fine without the amount to who may not read it', async ({ page }) => {
        await serve(page, { readsAmount: false });
        await page.goto(`${register}/visits/${visit().id}`);
        await expect(page.getByText('APN-CT1-0001')).toBeVisible();
        await expect(page.getByText(/73,519/)).toHaveCount(0);
        await expectSound(page, `authority-visit-${language}-${width}`);
      });

      test('the visits list and its dialog fit', async ({ page }) => {
        await serve(page, { readsAmount: true });
        await page.goto(`${register}/visits`);
        await page.getByRole('button', { name: /New visit|زيارة جديدة/ }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await expectSound(page, `authority-visit-new-${language}-${width}`);
      });
    });
  }
}
