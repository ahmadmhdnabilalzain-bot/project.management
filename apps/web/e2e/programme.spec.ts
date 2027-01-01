import { expect, test, type Page } from '@playwright/test';
import { programmeServer } from './programme-data';
import { fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// The programme over a fake API with synthetic records: English and Arabic, phone and desktop.
// With SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

const PLANNER = [
  'schedule:view',
  'schedule:edit',
  'schedule:import',
  'look_ahead:view',
  'look_ahead:edit',
];

async function open(page: Page, language: 'en' | 'ar') {
  await page.addInitScript((value) => {
    window.localStorage.setItem('pm.language', value);
  }, language);
  await fakeServer(page, { signedIn: true, permissions: PLANNER });
  const server = await programmeServer(page);
  await page.goto(`/projects/${PROJECT.projectId}/programme`);
  await expect(page.getByRole('table')).toBeVisible();
  return server;
}

async function picture(page: Page, name: string) {
  const dir = process.env['SCREENSHOT_DIR'];
  if (dir !== undefined) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

for (const language of ['en', 'ar'] as const) {
  for (const width of [390, 1440]) {
    test(`programme ${language} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, language);

      await expect(page.locator('html')).toHaveAttribute('dir', language === 'ar' ? 'rtl' : 'ltr');
      // The table and bars scroll inside their own frame; the page does not.
      expect(await outsideTheViewport(page)).toEqual([]);
      expect(await seriousViolations(page)).toEqual([]);
      await picture(page, `programme-${language}-${width}`);
    });
  }
}

test('a planner changes an activity with the keyboard', async ({ page }) => {
  const server = await open(page, 'en');

  await page.getByRole('button', { name: 'A30' }).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Edit activity' });
  await dialog.getByLabel(/Duration/).fill('12');
  expect(await seriousViolations(page)).toEqual([]);
  await picture(page, 'programme-activity');
  await dialog.getByLabel(/Duration/).press('Enter');

  await expect(dialog).toBeHidden();
  expect(server.changes).toMatchObject([
    { upsertActivities: [{ code: 'A30', durationDays: 12 }], upsertLinks: [{ type: 'FS' }] },
  ]);
});

test('the files dialog offers both formats and an import', async ({ page }) => {
  await open(page, 'en');

  await page.getByRole('button', { name: 'Files' }).click();
  const dialog = page.getByRole('dialog', { name: 'Files' });
  await expect(dialog.getByRole('button', { name: 'Primavera (XER)' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Replace the programme' })).toBeDisabled();
  expect(await seriousViolations(page)).toEqual([]);
  await picture(page, 'programme-files');
});

test('at 1440px the table and the bars are seen together, without scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, 'en');

  const frame = page.getByRole('region', { name: 'Activities of the programme' });
  expect(await frame.evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0);
});

for (const language of ['en', 'ar'] as const) {
  for (const width of [390, 1440]) {
    test(`look-ahead ${language} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, language);

      await page.getByRole('button', { name: /^(Look-ahead|الأعمال القادمة)$/ }).click();
      const dialog = page.getByRole('dialog');

      await expect(dialog.getByRole('link', { name: /BLK-7/ })).toBeVisible();
      expect(await outsideTheViewport(page)).toEqual([]);
      expect(await seriousViolations(page)).toEqual([]);
      await picture(page, `programme-look-ahead-${language}-${width}`);
    });

    test(`weekly plan ${language} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, language);

      await page.getByRole('button', { name: /^(Weekly plan|الخطة الأسبوعية)$/ }).click();
      const dialog = page.getByRole('dialog');

      await expect(dialog.getByRole('listitem').filter({ hasText: 'A20' })).toBeVisible();
      expect(await outsideTheViewport(page)).toEqual([]);
      expect(await seriousViolations(page)).toEqual([]);
      await picture(page, `programme-weekly-plan-${language}-${width}`);
    });

    test(`versions ${language} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, language);

      await page.getByRole('button', { name: /^(Versions|النسخ المحفوظة)$/ }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: /Tender programme/ }).click();

      await expect(dialog.getByRole('listitem').filter({ hasText: 'A20' })).toBeVisible();
      expect(await outsideTheViewport(page)).toEqual([]);
      expect(await seriousViolations(page)).toEqual([]);
      await picture(page, `programme-versions-${language}-${width}`);
    });
  }
}
