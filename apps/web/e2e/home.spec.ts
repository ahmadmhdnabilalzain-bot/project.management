import { expect, test } from '@playwright/test';
import { outsideTheViewport, PROJECT, seriousViolations, signIn, switchToArabic } from './support';

/** Home is a project's page: the only one a person has, or the one they choose. */
const SHOTS = process.env['SCREENSHOT_DIR'];
const SECOND = {
  ...PROJECT,
  projectId: '0190c7a1-0000-7000-8000-0000000000f2',
  name: 'Harbour Quay',
  code: 'HQ2',
};
const WORDS = {
  en: { home: 'Home', myWork: 'My work', choose: 'Choose a project', menu: 'Main navigation' },
  ar: { home: 'الرئيسية', myWork: 'مهامي', choose: 'اختاروا مشروعًا', menu: 'التنقل الرئيسي' },
} as const;

for (const language of ['en', 'ar'] as const) {
  for (const width of [1440, 834]) {
    const words = WORDS[language];
    const tag = `${language}-${String(width)}`;

    test(`Home stays in the only project (${tag})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await signIn(page);
      await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT.projectId}$`));
      if (language === 'ar') await switchToArabic(page);

      const menu = page.getByRole('navigation', { name: words.menu });
      const home = menu.getByRole('link', { name: words.home });
      await expect(home).toHaveAttribute('aria-current', 'page');
      await menu.getByRole('link', { name: words.myWork }).click();
      await expect(page.getByRole('heading', { level: 1, name: words.myWork })).toBeVisible();
      await home.click();
      await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT.projectId}$`));
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
    });

    test(`Home offers the choice between two projects (${tag})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await signIn(page, { projects: [PROJECT, SECOND] });
      if (language === 'ar') await switchToArabic(page);

      await expect(page.getByRole('heading', { level: 1, name: words.choose })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/home-choice-${tag}.png` });
      await page.getByRole('main').getByRole('link', { name: SECOND.name }).click();
      await expect(page).toHaveURL(new RegExp(`/projects/${SECOND.projectId}$`));
    });
  }
}
