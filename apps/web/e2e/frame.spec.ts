import { expect, test, type Page } from '@playwright/test';
import { PROJECT, seriousViolations, signIn, switchToArabic } from './support';

// The authenticated frame (top bar, project switcher, side navigation, page header, empty
// states) in both directions, over the fake API of support.ts.

const cases = [
  {
    language: 'en',
    direction: 'ltr',
    switchProject: 'Switch project',
    toggle: 'Collapsible navigation',
    nav: 'Main navigation',
    inbox: 'No updates yet',
    noProjects: 'No projects yet',
    home: 'Home',
    menu: 'Menu',
    status: 'System status',
  },
  {
    language: 'ar',
    direction: 'rtl',
    switchProject: 'تبديل المشروع',
    toggle: 'قائمة التنقل القابلة للطي',
    nav: 'التنقل الرئيسي',
    inbox: 'لا توجد مستجدات بعد',
    noProjects: 'لا توجد مشاريع بعد',
    home: 'الرئيسية',
    menu: 'القائمة',
    status: 'حالة النظام',
  },
] as const;

async function openFrame(
  page: Page,
  language: 'en' | 'ar',
  direction: 'ltr' | 'rtl',
): Promise<void> {
  await signIn(page, { signedIn: true, projects: [] });
  if (language === 'ar') await switchToArabic(page);
  await expect(page.locator('html')).toHaveAttribute('dir', direction);
}

for (const c of cases) {
  test.describe(`app frame (${c.language}, ${c.direction})`, () => {
    test('shows the top bar, navigation and My work with no updates yet', async ({ page }) => {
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

    test('collapses and expands the side navigation, and mirrors its chevron in RTL', async ({
      page,
    }) => {
      await openFrame(page, c.language, c.direction);

      const toggle = page.getByRole('button', { name: c.toggle });
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(page.getByRole('link', { name: c.home })).toBeVisible();
      // The collapsed toggle shows a chevron that points along the reading direction.
      const transform = await toggle.locator('svg').evaluate((svg) => getComputedStyle(svg).scale);
      if (c.direction === 'rtl') expect(transform).toMatch(/^-1/);
      else expect(transform).not.toMatch(/^-1/);
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    });

    test('on a phone the top bar is one row and the menu button opens the links', async ({
      page,
    }) => {
      await openFrame(page, c.language, c.direction);
      await page.setViewportSize({ width: 390, height: 800 });

      const bar = await page.getByRole('banner').boundingBox();
      // One 44px control and its padding.
      expect(bar?.height).toBeLessThanOrEqual(64);
      await expect(page.getByRole('navigation')).toHaveCount(0);
      await page.getByRole('button', { name: c.menu, exact: true }).click();
      await expect(
        page.getByRole('navigation', { name: c.nav }).getByRole('link', { name: c.home }),
      ).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
    });

    for (const width of [768, 834, 1024]) {
      test(`the product name and a long project name do not touch at ${String(width)}px`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 1100 });
        const name = 'Lagoon Heights, residential tower with podium and two basements';
        await signIn(page, { signedIn: true, projects: [{ ...PROJECT, name }] });
        if (c.language === 'ar') await switchToArabic(page);
        await page.goto(`/projects/${PROJECT.projectId}`);

        const bar = page.getByRole('banner');
        const product = bar.getByRole('link', { name: 'MubinFlow' });
        const switcher = page.getByRole('button', { name: c.switchProject });
        await expect(switcher).toContainText('Lagoon Heights');
        // What is drawn counts, not the box of the link: a name can run out of its box.
        const drawn = await product.evaluate((link) => {
          const range = document.createRange();
          range.selectNodeContents(link);
          const { left, right } = range.getBoundingClientRect();
          return { left, right };
        });
        const box = await switcher.boundingBox();
        if (!box) throw new Error('The switcher is not drawn.');
        expect(drawn.right <= box.x || drawn.left >= box.x + box.width).toBe(true);
        // Enough of the name to know the project by.
        expect(box.width).toBeGreaterThan(150);
        const { scrollWidth, clientWidth } = await page.evaluate(() => document.documentElement);
        expect(scrollWidth).toBe(clientWidth);
      });
    }

    for (const width of [390, 1280]) {
      test(`the open project switcher stays inside the viewport at ${String(width)}px`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 800 });
        await openFrame(page, c.language, c.direction);

        const trigger = page.getByRole('button', { name: c.switchProject });
        await trigger.click();
        await expect(page.getByRole('heading', { name: c.noProjects })).toBeVisible();

        // No horizontal page scroll, and the panel itself is inside the viewport on both sides.
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        expect(overflow.scrollWidth).toBe(overflow.clientWidth);
        const panelId = await trigger.getAttribute('aria-controls');
        const panel = await page.locator(`[id="${panelId ?? ''}"]`).boundingBox();
        expect(panel).not.toBeNull();
        if (panel) {
          expect(panel.x).toBeGreaterThanOrEqual(0);
          expect(panel.x + panel.width).toBeLessThanOrEqual(width);
        }
      });
    }

    test('loads a page on demand and shows no serious axe violations, including contrast', async ({
      page,
    }) => {
      await openFrame(page, c.language, c.direction);

      expect(await seriousViolations(page)).toEqual([]);

      await page.getByRole('button', { name: c.switchProject }).click();
      await expect(page.getByRole('heading', { name: c.noProjects })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      await page.keyboard.press('Escape');

      await page.getByRole('button', { name: c.toggle }).click();
      expect(await seriousViolations(page)).toEqual([]);

      // Not in this person's menu: opened by its address.
      await expect(page.getByRole('link', { name: c.status })).toHaveCount(0);
      await page.goto('/status');
      await expect(
        page.getByRole('main').getByRole('heading', { level: 1, name: c.status }),
      ).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
    });
  });
}

// A dropped connection, or a release that replaced the file the open tab asks for.
test('"Try again" fetches a screen whose code did not arrive the first time', async ({ page }) => {
  await signIn(page);
  // Without an answer the page says "not found" instead of its own name.
  await page.route(
    (url) => url.pathname === `/api/v1/projects/${PROJECT.projectId}/inspection-requests`,
    (route) => route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.goto(`/projects/${PROJECT.projectId}`);
  const chunk = (url: URL) => url.pathname.endsWith('/features/quality/route.lazy.tsx');
  await page.route(chunk, (route) => route.abort());

  await page.getByRole('navigation').getByRole('link', { name: 'Quality' }).click();
  const retry = page.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeVisible();
  await page.unroute(chunk);
  await retry.click();

  await expect(
    page.getByRole('main').getByRole('heading', { level: 1, name: 'Quality' }),
  ).toBeVisible();
});
