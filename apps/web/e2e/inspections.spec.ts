import { expect, test, type Page } from '@playwright/test';
import { CHOICES, inspection, SEEN_BY, summary } from '../src/test/fake-inspections';
import { fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// The inspection requests and one request as each of three parties, over a fake API with
// synthetic records. With SCREENSHOT_DIR set, the same run writes the pictures.

const records = {
  contractor: SEEN_BY.contractor,
  consultant: SEEN_BY.consultant,
  client: SEEN_BY.client,
};
const rows = [
  summary(inspection()),
  summary(
    inspection({
      id: '0190c7a1-0000-7000-8000-00000000c099',
      ref: 'MT1-WIR-ST-0011',
      status: 'returned',
      attemptNo: 2,
      scheduledFor: null,
    }),
  ),
];

async function serve(page: Page, record = records.contractor) {
  await page.clock.setFixedTime('2026-12-23T06:00:00.000Z');
  await fakeServer(page, { signedIn: true, permissions: ['wir:view'] });
  const at = `/api/v1/projects/${PROJECT.projectId}/inspection-`;
  await page.route(
    (url) => url.pathname.startsWith(at),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('-choices')) return route.fulfill({ json: CHOICES });
      if (path.endsWith('-requests')) {
        return route.fulfill({ json: { items: rows, nextCursor: null } });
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

const list = `/projects/${PROJECT.projectId}/quality`;
const one = `${list}/inspections/${records.contractor.id}`;

for (const language of ['en', 'ar'] as const) {
  for (const [width, height] of [
    [390, 844],
    [834, 1112],
    [1440, 900],
  ] as const) {
    test.describe(`${language}, ${width}`, () => {
      test.use({ viewport: { width, height }, locale: language, deviceScaleFactor: 2 });
      const rtl = language === 'ar' ? 'rtl' : 'ltr';

      test('the list reads well', async ({ page }) => {
        await serve(page);
        await page.goto(list);
        await expect(page.locator('html')).toHaveAttribute('dir', rtl);
        await expect(page.getByRole('link', { name: 'MT1-WIR-ST-0012' })).toBeVisible();
        await expectSound(page, `inspections-${language}-${width}`);
      });

      for (const [party, record] of Object.entries(records)) {
        test(`the request as the ${party} sees it`, async ({ page }) => {
          await serve(page, record);
          await page.goto(one);
          await expect(page.getByRole('heading', { level: 1 })).toContainText('MT1-WIR-ST-0012');
          await expectSound(page, `inspection-${party}-${language}-${width}`);
        });
      }

      test('the new request dialog fits', async ({ page }) => {
        await serve(page);
        await page.goto(list);
        await page.getByRole('button', { name: /New request|طلب جديد/ }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await expectSound(page, `inspection-new-${language}-${width}`);
      });
    });
  }
}
