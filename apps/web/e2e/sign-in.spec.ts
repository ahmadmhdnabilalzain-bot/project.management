import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// The dev realm user from infra/docker/keycloak/import/pm-dev-realm.json.
// DEV-ONLY credentials for the throwaway local Keycloak; never valid anywhere else.
const DEV_USERNAME = 'dev.user';
const DEV_PASSWORD = 'dev-only-password';
const DEV_DISPLAY_NAME = 'Dev User';

async function signIn(page: Page): Promise<void> {
  await page.goto('/');
  // An anonymous visit is redirected to the Keycloak login page.
  await expect(page).toHaveURL(/127\.0\.0\.1:8080\/realms\/pm-dev\//);
  await page.locator('#username').fill(DEV_USERNAME);
  await page.locator('#password').fill(DEV_PASSWORD);
  await page.locator('#kc-login').click();
  await expect(page).toHaveURL('http://127.0.0.1:5173/');
}

test('signs in through Keycloak, switches to Arabic (RTL), and signs out', async ({ page }) => {
  await signIn(page);

  // The shell shows the signed-in user's name.
  await expect(
    page.getByRole('button', { name: new RegExp(`Account menu for ${DEV_DISPLAY_NAME}`) }),
  ).toBeVisible();
  await expect(page.getByText(`Welcome, ${DEV_DISPLAY_NAME}`)).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

  // No token is ever written to web storage.
  const stored = await page.evaluate(
    () =>
      JSON.stringify(Object.entries(localStorage)) + JSON.stringify(Object.entries(sessionStorage)),
  );
  expect(stored).not.toMatch(/access_token|refresh_token|id_token|eyJ/);

  // Switch to Arabic: dir flips, text changes, and the choice survives a reload.
  await page.getByRole('button', { name: /Switch language to/ }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.getByRole('heading', { level: 1, name: 'لوحة المعلومات' })).toBeVisible();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

  // Sign out ends the Keycloak session: the next visit asks for credentials again.
  await page.getByRole('button', { name: /قائمة الحساب/ }).click();
  await page.getByRole('button', { name: 'تسجيل الخروج' }).click();
  await expect(page).toHaveURL(/127\.0\.0\.1:8080\/realms\/pm-dev\//);
  await page.goto('/');
  await expect(page.locator('#username')).toBeVisible();
});

for (const { language, direction } of [
  { language: 'en', direction: 'ltr' },
  { language: 'ar', direction: 'rtl' },
] as const) {
  test(`the shell has no serious or critical axe violations, including contrast (${language}, ${direction})`, async ({
    page,
  }) => {
    await signIn(page);
    if (language === 'ar') {
      await page.getByRole('button', { name: /Switch language to/ }).click();
    }
    await expect(page.locator('html')).toHaveAttribute('dir', direction);
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const serious = results.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical',
    );
    expect(
      serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
    ).toEqual([]);
  });
}
