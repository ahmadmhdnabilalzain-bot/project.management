import { expect, test } from '@playwright/test';
import { fakeServer, seriousViolations, switchToArabic } from './support';

for (const language of ['en', 'ar'] as const) {
  test(`the account menu shows the code for a phone, ${language}`, async ({ page }) => {
    await fakeServer(page, { signedIn: true });
    await page.route('**/api/mobile/installation', (route) =>
      route.fulfill({
        json: {
          issuer: 'https://sso.example.test/realms/pm',
          clientId: 'pm-mobile',
          minimumAppVersion: '0.1.0',
        },
      }),
    );
    await page.goto('/');
    if (language === 'ar') await switchToArabic(page);

    await page.getByRole('button', { name: /Dev User/ }).click();
    await page
      .getByRole('button', { name: language === 'en' ? 'Connect a phone' : 'ربط هاتف' })
      .click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('img')).toBeVisible();
    await expect(dialog.getByText('http://127.0.0.1:5173', { exact: true })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    const picture = process.env['PHONE_CODE_PICTURE'];
    if (picture) await page.screenshot({ path: `${picture}-${language}.png` });
  });
}
