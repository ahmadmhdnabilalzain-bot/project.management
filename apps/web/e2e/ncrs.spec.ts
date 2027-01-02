import { expect, test, type Page } from '@playwright/test';
import { NCR_CHOICES, NCR_COST, ncr, ncrResponse, ncrRow } from '../src/test/fake-ncrs';
import { fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// The non-conformance register, one report and its forms, over a fake API with synthetic records.
// With SCREENSHOT_DIR set, the same run writes the pictures.

const accepting = ncr({
  status: 'rca_proposed',
  costState: 'decided',
  hasCost: true,
  responses: [ncrResponse()],
  openStep: { stepId: '0190c7a1-0000-7000-8000-000000000699', rowVersion: 1 },
});
const answering = ncr({
  id: '0190c7a1-0000-7000-8000-000000000698',
  ref: 'TWR-NCR-0005',
  status: 'acknowledged',
  severity: 'critical',
  actions: ['respond'],
});

async function serve(page: Page) {
  await page.clock.setFixedTime('2027-01-02T06:00:00.000Z');
  await fakeServer(page, { signedIn: true, permissions: ['ncr:view', 'ncr:view_cost'] });
  const at = `/api/v1/projects/${PROJECT.projectId}/`;
  await page.route(
    (url) => url.pathname.startsWith(`${at}ncr`),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/ncr-choices')) return route.fulfill({ json: NCR_CHOICES });
      if (path.endsWith('/cost')) return route.fulfill({ json: NCR_COST });
      if (path.endsWith('/ncrs')) {
        const items = [accepting, answering].map(ncrRow);
        return route.fulfill({ json: { items, nextCursor: null } });
      }
      return route.fulfill({ json: path.endsWith(answering.id) ? answering : accepting });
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

const list = `/projects/${PROJECT.projectId}/ncrs`;

for (const language of ['en', 'ar'] as const) {
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ] as const) {
    test.describe(`${language}, ${width}`, () => {
      test.use({ viewport: { width, height }, locale: language, deviceScaleFactor: 2 });

      test('the register and its form fit and read well', async ({ page }) => {
        await serve(page);
        await page.goto(list);
        await expect(page.locator('html')).toHaveAttribute(
          'dir',
          language === 'ar' ? 'rtl' : 'ltr',
        );
        await expect(page.getByRole('link', { name: 'TWR-NCR-0004' })).toBeVisible();
        await expectSound(page, `ncrs-${language}-${width}`);
        await page.getByRole('button', { name: /New report|تقرير جديد/ }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await expectSound(page, `ncr-new-${language}-${width}`);
      });

      test('a report to accept, with its cost, fits', async ({ page }) => {
        await serve(page);
        await page.goto(`${list}/${accepting.id}`);
        await expect(page.getByText(/1,250\.50|١٬٢٥٠٫٥٠/)).toBeVisible();
        await expectSound(page, `ncr-accept-${language}-${width}`);
      });

      test('the root cause form fits', async ({ page }) => {
        await serve(page);
        await page.goto(`${list}/${answering.id}`);
        await page.getByRole('button', { name: /^(Propose action|اقتراح إجراء)$/ }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await expectSound(page, `ncr-respond-${language}-${width}`);
      });
    });
  }
}
