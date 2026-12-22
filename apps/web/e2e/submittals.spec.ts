import { expect, test, type Page } from '@playwright/test';
import { FILES, submittals } from './submittal-data';
import { fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// The submittal register and one submittal, over a fake API with synthetic records. With
// SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

async function serveSubmittals(page: Page, language: 'en' | 'ar') {
  const records = submittals(language);
  await fakeServer(page, {
    signedIn: true,
    permissions: ['submittal:view', 'submittal:create'],
    displayName: 'Mariam Haddad',
  });
  await page.route(
    (url) => url.pathname === `/api/v1/projects/${PROJECT.projectId}/attachments`,
    (route) => {
      const recordId = new URL(route.request().url()).searchParams.get('recordId');
      return route.fulfill({
        json: { items: FILES.filter((file) => file.recordId === recordId), nextCursor: null },
      });
    },
  );
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/submittals`),
    (route) => {
      const url = new URL(route.request().url());
      const one = records.find((record) => url.pathname.endsWith(`/${record.id}`));
      return route.fulfill({
        json: one ?? { data: records, page: { limit: 50, nextCursor: null } },
      });
    },
  );
}

const register = `/projects/${PROJECT.projectId}/document-control/submittals`;
const [TO_DECIDE, DRAFT] = submittals('en');
const screens = [
  { name: 'submittals', path: register, ready: /MT-MAS-AR-014/ },
  { name: 'submittal-review', path: `${register}/${TO_DECIDE?.id ?? ''}`, ready: /./ },
  { name: 'submittal-draft', path: `${register}/${DRAFT?.id ?? ''}`, ready: /./ },
] as const;

const widths = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

const shots = process.env['SCREENSHOT_DIR'];

/** Accessible, nothing cut off and no sideways scroll. */
async function expectSound(page: Page) {
  expect(await seriousViolations(page)).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(await outsideTheViewport(page)).toEqual([]);
}

async function picture(page: Page, name: string) {
  if (!shots) return;
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

for (const language of ['en', 'ar'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    for (const size of widths) {
      test.describe(`${language}, ${scheme}, ${size.name}`, () => {
        test.use({
          viewport: { width: size.width, height: size.height },
          locale: language,
          colorScheme: scheme,
          deviceScaleFactor: 2,
        });

        for (const screen of screens) {
          test(`${screen.name}: accessible and no sideways scroll`, async ({ page }) => {
            await serveSubmittals(page, language);
            await page.goto(screen.path);
            await expect(page.locator('html')).toHaveAttribute(
              'dir',
              language === 'ar' ? 'rtl' : 'ltr',
            );
            await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
            await expect(page.getByText(screen.ready).first()).toBeVisible();
            await expectSound(page);
            await picture(page, `${screen.name}-${language}-${scheme}-${size.name}`);
          });
        }

        test('choosing a code that needs a reason: accessible and fits', async ({ page }) => {
          await serveSubmittals(page, language);
          await page.goto(screens[1].path);
          await page.getByRole('radio', { name: /^C · / }).check();
          await expect(page.getByRole('textbox')).toBeVisible();
          await expectSound(page);
          await picture(page, `submittal-reason-${language}-${scheme}-${size.name}`);
        });

        test('the draft form: accessible and fits', async ({ page }) => {
          await serveSubmittals(page, language);
          await page.goto(register);
          await page.getByRole('button', { name: /^(New submittal|تقديم جديد)$/ }).click();
          await expect(page.getByRole('dialog')).toBeVisible();
          await expectSound(page);
          await picture(page, `submittal-form-${language}-${scheme}-${size.name}`);
        });
      });
    }
  }
}
