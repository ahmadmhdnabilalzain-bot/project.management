import { expect, test, type Page } from '@playwright/test';
import { ROUND, SNAG_CHOICES, snag, snagRow } from '../src/test/fake-snags';
import { fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// The snag list, one snag and its forms, over a fake API with synthetic records. With
// SCREENSHOT_DIR set, the same run writes the pictures.

const assigned = snag({
  status: 'assigned',
  dueOn: '2027-01-08',
  assignedOrgId: '0190c7a1-0000-7000-8000-000000000512',
  assignedName: { nameEn: 'Gulf Build', nameAr: 'الخليج للبناء' },
  openStep: { stepId: '0190c7a1-0000-7000-8000-000000000599', rowVersion: 1 },
});
const open = snag({
  id: '0190c7a1-0000-7000-8000-000000000598',
  ref: 'TWR-SNG-0008',
  criticality: 'critical',
  actions: ['edit', 'assign'],
});

async function serve(page: Page) {
  await page.clock.setFixedTime('2027-01-02T06:00:00.000Z');
  await fakeServer(page, { signedIn: true, permissions: ['snag:view', 'snag:fix'] });
  const at = `/api/v1/projects/${PROJECT.projectId}/`;
  await page.route(
    (url) => url.pathname.startsWith(`${at}snag`) || url.pathname === `${at}attachments`,
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/attachments')) {
        return route.fulfill({ json: { items: [], nextCursor: null } });
      }
      if (path.endsWith('/snag-choices')) return route.fulfill({ json: SNAG_CHOICES });
      if (path.endsWith('/snag-lists')) return route.fulfill({ json: { items: [ROUND] } });
      if (path.endsWith('/snags')) {
        const items = [assigned, open].map(snagRow);
        return route.fulfill({ json: { items, nextCursor: null } });
      }
      return route.fulfill({ json: path.endsWith(open.id) ? open : assigned });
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

const list = `/projects/${PROJECT.projectId}/snags`;

for (const language of ['en', 'ar'] as const) {
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ] as const) {
    test.describe(`${language}, ${width}`, () => {
      test.use({ viewport: { width, height }, locale: language, deviceScaleFactor: 2 });

      test('the list and its forms fit and read well', async ({ page }) => {
        await serve(page);
        await page.goto(list);
        await expect(page.locator('html')).toHaveAttribute(
          'dir',
          language === 'ar' ? 'rtl' : 'ltr',
        );
        await expect(page.getByRole('link', { name: 'TWR-SNG-0007' })).toBeVisible();
        await expectSound(page, `snags-${language}-${width}`);
        await page.getByRole('button', { name: /Log a snag|تسجيل ملاحظة/ }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await expectSound(page, `snag-new-${language}-${width}`);
      });

      test('a snag to repair fits', async ({ page }) => {
        await serve(page);
        await page.goto(`${list}/${assigned.id}`);
        await expect(
          page.getByRole('button', { name: /Report repaired|تم الإصلاح/ }),
        ).toBeVisible();
        await expectSound(page, `snag-repair-${language}-${width}`);
      });

      test('a snag to assign fits', async ({ page }) => {
        await serve(page);
        await page.goto(`${list}/${open.id}`);
        await page.getByRole('button', { name: /^(Assign|إسناد)$/ }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await expectSound(page, `snag-assign-${language}-${width}`);
      });
    });
  }
}
