import { expect, test, type Page } from '@playwright/test';
import {
  askForStepUp,
  COMPANY,
  fakeServer,
  PROJECT,
  SECOND_COMPANY,
  seriousViolations,
  takeOtherCompany,
} from './support';

// Every screen this slice adds, at phone and desktop width, in both directions. With
// SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

const widths = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

const screens: readonly {
  name: string;
  open: (page: Page) => Promise<void>;
}[] = [
  {
    name: 'signed-out',
    open: async (page) => {
      await fakeServer(page);
      await page.goto('/signed-out');
    },
  },
  {
    name: 'login-failed',
    open: async (page) => {
      await fakeServer(page);
      await page.goto('/login-failed?code=IDENTITY_NOT_LINKED');
    },
  },
  {
    name: 'company-chooser',
    open: async (page) => {
      await fakeServer(page, {
        signedIn: true,
        organisationId: null,
        companies: [COMPANY, SECOND_COMPANY],
      });
      await page.goto('/');
    },
  },
  {
    name: 'project',
    open: async (page) => {
      await fakeServer(page, { signedIn: true });
      await page.goto(`/projects/${PROJECT.projectId}`);
    },
  },
  {
    name: 'account-menu',
    open: async (page) => {
      await fakeServer(page, { signedIn: true, companies: [COMPANY, SECOND_COMPANY] });
      await page.goto(`/projects/${PROJECT.projectId}`);
      await page.getByRole('button', { name: /Account menu|قائمة الحساب/ }).click();
    },
  },
  {
    name: 'project-picker',
    open: async (page) => {
      await fakeServer(page, { signedIn: true });
      await page.goto(`/projects/${PROJECT.projectId}`);
      await page.getByRole('button', { name: /Switch project|تبديل المشروع/ }).click();
      await expect(page.getByRole('button', { name: new RegExp(PROJECT.code) })).toBeVisible();
    },
  },
  {
    name: 'step-up-required',
    open: async (page) => {
      await fakeServer(page, { signedIn: true, companies: [COMPANY, SECOND_COMPANY] });
      await askForStepUp(page);
      await page.goto(`/projects/${PROJECT.projectId}`);
      await takeOtherCompany(page);
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
  {
    name: 'step-up-failed',
    open: async (page) => {
      await fakeServer(page, { signedIn: true });
      await page.goto(`/projects/${PROJECT.projectId}?step_up=failed`);
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
  {
    name: 'step-up-wait',
    open: async (page) => {
      await fakeServer(page, { signedIn: true });
      await page.goto(`/projects/${PROJECT.projectId}?step_up=wait&retry_in=2`);
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
  {
    name: 'step-up-wait-over',
    open: async (page) => {
      await page.clock.install();
      await fakeServer(page, { signedIn: true });
      await page.goto(`/projects/${PROJECT.projectId}?step_up=wait&retry_in=2`);
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.clock.fastForward('02:00');
      const onward = /Sign in again|تسجيل الدخول مرة أخرى/;
      await expect(page.getByRole('dialog').getByRole('button', { name: onward })).toBeVisible();
    },
  },
];

/**
 * Controls cut off at a side. Scroll width alone misses this in right-to-left and for open panels.
 * The navigation row scrolls on purpose, so it is left out.
 */
async function outsideTheViewport(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('button, a, h1, p')]
      .filter((element) => !element.closest('nav') && element.getClientRects().length > 0)
      .filter((element) => {
        const box = element.getBoundingClientRect();
        // 1px wide: visually hidden text such as the skip link.
        return box.width > 1 && (box.left < -0.5 || box.right > window.innerWidth + 0.5);
      })
      .map((element) => element.textContent.trim()),
  );
}

const shots = process.env['SCREENSHOT_DIR'];

const looks = (['en', 'ar'] as const).flatMap((language) =>
  (['light', 'dark'] as const).map((scheme) => ({ language, scheme })),
);

for (const { language, scheme } of looks) {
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
          await screen.open(page);
          await expect(page.locator('html')).toHaveAttribute(
            'dir',
            language === 'ar' ? 'rtl' : 'ltr',
          );
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

          expect(await seriousViolations(page)).toEqual([]);
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          );
          expect(overflow).toBeLessThanOrEqual(0);
          expect(await outsideTheViewport(page)).toEqual([]);
          if (shots) {
            await page.screenshot({
              path: `${shots}/${screen.name}-${language}-${scheme}-${size.name}.png`,
            });
          }
        });
      }
    });
  }
}

test('a held-back action goes to sign in again and comes back to the same page', async ({
  page,
}) => {
  const state = await fakeServer(page, {
    signedIn: true,
    companies: [COMPANY, SECOND_COMPANY],
  });
  await askForStepUp(page);
  // The real server goes through the identity provider; here it refuses and sends the page back.
  await page.route(
    (url) => url.pathname === '/api/auth/step-up',
    (route) => {
      const returnTo = new URL(route.request().url()).searchParams.get('return_to') ?? '/';
      return route.fulfill({ status: 302, headers: { location: `${returnTo}?step_up=failed` } });
    },
  );
  await page.goto(`/projects/${PROJECT.projectId}`);
  await takeOtherCompany(page);
  await expect(page.getByRole('dialog', { name: 'Confirm it’s you' })).toBeVisible();

  await page.getByRole('button', { name: 'Continue to sign-in' }).click();

  await expect(page.getByRole('dialog', { name: 'We could not confirm it was you' })).toBeVisible();
  await page.getByText('Close', { exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT.projectId}$`));
  expect(state.signedIn).toBe(true);
});

for (const put of ['Escape', 'Not now'] as const) {
  test(`putting the prompt off with ${put} leaves the person on the account button`, async ({
    page,
  }) => {
    await fakeServer(page, { signedIn: true, companies: [COMPANY, SECOND_COMPANY] });
    await askForStepUp(page);
    await page.goto(`/projects/${PROJECT.projectId}`);
    await takeOtherCompany(page);
    const dialog = page.getByRole('dialog', { name: 'Confirm it’s you' });
    await expect(dialog.getByRole('button', { name: 'Continue to sign-in' })).toBeFocused();
    // The menu that held the action is gone, and nothing says a second thing went wrong.
    await expect(page.getByText('The company could not be changed')).toBeHidden();

    if (put === 'Escape') await page.keyboard.press('Escape');
    else await page.getByRole('button', { name: put }).click();

    await expect(dialog).toBeHidden();
    const account = page.getByRole('button', { name: /Account menu/ });
    await expect(account).toBeFocused();
    await expect(account).toHaveAttribute('aria-expanded', 'false');
  });
}

test('once on its way to sign-in the prompt stays, however often Escape is pressed', async ({
  page,
}) => {
  await fakeServer(page, { signedIn: true, companies: [COMPANY, SECOND_COMPANY] });
  await askForStepUp(page);
  // An answer with no content leaves the app where it is, as a navigation that stalls does.
  await page.route('**/api/auth/step-up**', (route) => route.fulfill({ status: 204 }));
  await page.goto(`/projects/${PROJECT.projectId}`);
  await takeOtherCompany(page);
  const dialog = page.getByRole('dialog', { name: 'Confirm it’s you' });
  await dialog.getByRole('button', { name: 'Continue to sign-in' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Opening the sign-in page…');

  for (let press = 0; press < 3; press += 1) await page.keyboard.press('Escape');

  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Not now' })).toBeHidden();
});
