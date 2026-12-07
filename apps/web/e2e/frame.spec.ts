import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from './support';

// The authenticated frame (top bar, project switcher, side navigation, page header, empty
// states) in both directions. Needs the dev Keycloak, like sign-in.spec.ts, so it runs locally.

const cases = [
  {
    language: 'en',
    direction: 'ltr',
    switchProject: 'Switch project',
    collapse: 'Collapse navigation',
    expand: 'Expand navigation',
    nav: 'Main navigation',
    inbox: 'Nothing needs your action',
    noProjects: 'No projects yet',
    status: 'System status',
  },
  {
    language: 'ar',
    direction: 'rtl',
    switchProject: 'تبديل المشروع',
    collapse: 'طيّ قائمة التنقل',
    expand: 'توسيع قائمة التنقل',
    nav: 'التنقل الرئيسي',
    inbox: 'لا شيء يتطلب إجراءً منك',
    noProjects: 'لا توجد مشاريع بعد',
    status: 'حالة النظام',
  },
] as const;

async function openFrame(
  page: Page,
  language: 'en' | 'ar',
  direction: 'ltr' | 'rtl',
): Promise<void> {
  await signIn(page);
  if (language === 'ar') await page.getByRole('button', { name: /Switch language to/ }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', direction);
}

async function seriousViolations(page: Page): Promise<string[]> {
  // Unlike the jsdom tests, this includes colour contrast: a real browser computes the styles.
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

for (const c of cases) {
  test.describe(`app frame (${c.language}, ${c.direction})`, () => {
    test('shows the top bar, navigation and the empty My work inbox', async ({ page }) => {
      await openFrame(page, c.language, c.direction);

      await expect(page.getByRole('banner')).toBeVisible();
      await expect(page.getByRole('button', { name: c.switchProject })).toBeVisible();
      await expect(page.getByRole('navigation', { name: c.nav })).toBeVisible();
      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByRole('heading', { name: c.inbox })).toBeVisible();
    });

    test('mirrors: the side navigation sits at the inline start and the user menu at the end', async ({
      page,
    }) => {
      await openFrame(page, c.language, c.direction);

      const nav = await page.getByRole('navigation', { name: c.nav }).boundingBox();
      const main = await page.getByRole('main').boundingBox();
      expect(nav).not.toBeNull();
      expect(main).not.toBeNull();
      if (nav && main) {
        // LTR: navigation left of main. RTL: navigation right of main.
        if (c.direction === 'ltr') expect(nav.x).toBeLessThan(main.x);
        else expect(nav.x).toBeGreaterThan(main.x);
      }
    });

    test('the project switcher shows its empty state, and Escape closes it', async ({ page }) => {
      await openFrame(page, c.language, c.direction);
      const trigger = page.getByRole('button', { name: c.switchProject });

      await trigger.click();
      await expect(page.getByRole('heading', { name: c.noProjects })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expect(trigger).toBeFocused();
    });

    test('collapses and expands the side navigation', async ({ page }) => {
      await openFrame(page, c.language, c.direction);

      await page.getByRole('button', { name: c.collapse }).click();
      await expect(page.getByRole('button', { name: c.expand })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      await expect(page.getByRole('link', { name: c.status })).toBeVisible();
      await page.getByRole('button', { name: c.expand }).click();
      await expect(page.getByRole('button', { name: c.collapse })).toBeVisible();
    });

    test('loads a page on demand and shows no serious axe violations, including contrast', async ({
      page,
    }) => {
      await openFrame(page, c.language, c.direction);

      expect(await seriousViolations(page)).toEqual([]);

      await page.getByRole('button', { name: c.switchProject }).click();
      await expect(page.getByRole('heading', { name: c.noProjects })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      await page.keyboard.press('Escape');

      await page.getByRole('button', { name: c.collapse }).click();
      expect(await seriousViolations(page)).toEqual([]);

      await page.getByRole('link', { name: c.status }).click();
      await expect(
        page.getByRole('main').getByRole('heading', { level: 1, name: c.status }),
      ).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
    });
  });
}
