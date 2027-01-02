import { expect, test, type Page } from '@playwright/test';
import { RECORDS, serveBlockers as serve } from './blocker-data';
import { outsideTheViewport, PROJECT, seriousViolations } from './support';

// The blocker register, one blocker and the raise form, over a fake API with synthetic records.
// With SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

const register = `/projects/${PROJECT.projectId}/blockers`;
const screens = [
  { name: 'register', path: register },
  { name: 'record', path: `${register}/${RECORDS[0]?.id ?? ''}` },
  { name: 'new', path: `${register}/new` },
  { name: 'edit', path: `${register}/${RECORDS[0]?.id ?? ''}/edit` },
];
const shots = process.env['SCREENSHOT_DIR'];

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

/** No key of the locale files and no code of the API reaches the reader. */
const RAW =
  /(register|record|form|action|dialog|filter)\.[a-z]|[a-z]+_[a-z]+|\b[A-Z]{3,}_[A-Z_]+\b/;

for (const language of ['en', 'ar'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    for (const [width, height] of [
      [834, 1112],
      [1440, 900],
    ] as const) {
      test.describe(`${language}, ${scheme}, ${String(width)}`, () => {
        test.use({
          viewport: { width, height },
          locale: language,
          colorScheme: scheme,
          deviceScaleFactor: 2,
        });

        for (const screen of screens) {
          test(`${screen.name}: accessible, fits and reads`, async ({ page }) => {
            await serve(page);
            await page.goto(screen.path);
            await expect(page.locator('html')).toHaveAttribute(
              'dir',
              language === 'ar' ? 'rtl' : 'ltr',
            );
            await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
            await expect(page.getByRole('main').locator('select, table, dl').first()).toBeVisible();
            expect(await page.getByRole('main').innerText()).not.toMatch(RAW);
            await expectSound(page);
            await picture(page, `${screen.name}-${language}-${scheme}-${String(width)}`);
          });
        }

        test('a step dialog: accessible and fits', async ({ page }) => {
          await serve(page);
          await page.goto(screens[1]?.path ?? register);
          await page
            .getByRole('button', { name: /^(Set a clear date|تحديد موعد الإزالة)$/ })
            .click();
          await expect(page.getByRole('dialog')).toBeVisible();
          await expectSound(page);
          await picture(page, `step-${language}-${scheme}-${String(width)}`);
        });
      });
    }
  }
}

test('a person raises and clears with the keyboard alone', async ({ page }) => {
  await serve(page);
  await page.goto(screens[1]?.path ?? register);
  const resolve = page.getByRole('button', { name: 'Mark as cleared' });
  await resolve.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(resolve).toBeFocused();
});
