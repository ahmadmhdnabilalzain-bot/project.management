import { expect, test, type Page } from '@playwright/test';
import { MATERIAL_CHOICES, materialInspection, summary } from '../src/test/fake-inspections';
import { fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// The material inspections as the storekeeper meets them: the register, one delivery and the form,
// over a fake API with synthetic records.

const record = materialInspection({ status: 'draft', actions: ['edit', 'move', 'submit'] });

async function serve(page: Page) {
  await page.clock.setFixedTime('2026-12-23T06:00:00.000Z');
  await fakeServer(page, { signedIn: true, permissions: ['mir:view'] });
  const at = `/api/v1/projects/${PROJECT.projectId}/material-inspection`;
  await page.route(
    (url) => url.pathname.startsWith(at),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('-choices')) return route.fulfill({ json: MATERIAL_CHOICES });
      if (path.endsWith('-inspections')) {
        return route.fulfill({ json: { items: [summary(record)], nextCursor: null } });
      }
      return route.fulfill({ json: record });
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

const list = `/projects/${PROJECT.projectId}/quality/materials`;

for (const language of ['en', 'ar'] as const) {
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ] as const) {
    test.describe(`${language}, ${width}`, () => {
      test.use({ viewport: { width, height }, locale: language, deviceScaleFactor: 2 });

      test('the register reads well', async ({ page }) => {
        await serve(page);
        await page.goto(list);
        await expect(page.getByRole('link', { name: record.ref })).toBeVisible();
        await expectSound(page, `materials-${language}-${width}`);
      });

      test('the delivery reads well', async ({ page }) => {
        await serve(page);
        await page.goto(`${list}/${record.id}`);
        await expect(page.getByText('12.5 m3')).toBeVisible();
        await expectSound(page, `material-${language}-${width}`);
      });

      test('the new request fits', async ({ page }) => {
        await serve(page);
        await page.goto(list);
        await page.getByRole('button', { name: /New request|طلب جديد/ }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await expectSound(page, `material-new-${language}-${width}`);
      });
    });
  }
}
