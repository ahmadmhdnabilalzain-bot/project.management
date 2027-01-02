import { expect, test, type Page } from '@playwright/test';
import { CERTIFICATE, ITEM, METER } from './handover-data';
import { fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// Readiness, the package and a certificate, over a fake API with synthetic records. With
// SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

async function serveHandover(page: Page, language: 'en' | 'ar') {
  await page.clock.setFixedTime('2027-01-12T06:00:00.000Z');
  await page.addInitScript((value) => {
    window.localStorage.setItem('pm.language', value);
  }, language);
  await fakeServer(page, {
    signedIn: true,
    permissions: ['closeout:view', 'toc:view'],
    displayName: 'Mariam Haddad',
  });
  const base = `/api/v1/projects/${PROJECT.projectId}/`;
  const answers: Readonly<Record<string, unknown>> = {
    'handover-meter': METER,
    'handover-attestations': { items: [], mayAttest: true },
    'closeout-items': {
      data: [ITEM],
      page: { limit: 50, nextCursor: null },
      mayCreate: false,
      mayGenerate: true,
    },
    [`closeout-items/${ITEM.id}`]: ITEM,
    tocs: { data: [CERTIFICATE], mayCreate: false },
    [`tocs/${CERTIFICATE.id}`]: CERTIFICATE,
  };
  await page.route(
    (url) => url.pathname.startsWith(base) && url.pathname.slice(base.length) in answers,
    (route) =>
      route.fulfill({ json: answers[new URL(route.request().url()).pathname.slice(base.length)] }),
  );
}

const root = `/projects/${PROJECT.projectId}/handover`;
const screens = [
  { name: 'readiness', path: root, ready: 'a[href$="/handover/items/' + ITEM.id + '"]' },
  { name: 'package', path: `${root}/items`, ready: 'main h2' },
  { name: 'item', path: `${root}/items/${ITEM.id}`, ready: 'main ol li' },
  { name: 'certificate', path: `${root}/certificates/${CERTIFICATE.id}`, ready: 'main dl' },
] as const;
const widths = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

for (const language of ['en', 'ar'] as const) {
  for (const size of widths) {
    for (const screen of screens) {
      test(`the ${screen.name} page reads well on a ${size.name} in ${language}`, async ({
        page,
      }) => {
        await page.setViewportSize(size);
        await serveHandover(page, language);
        await page.goto(screen.path);
        await expect(page.locator(screen.ready).first()).toBeVisible();

        await expect(page.locator('html')).toHaveAttribute(
          'dir',
          language === 'ar' ? 'rtl' : 'ltr',
        );
        expect(await seriousViolations(page)).toEqual([]);
        expect(await outsideTheViewport(page)).toEqual([]);
        const folder = process.env['SCREENSHOT_DIR'];
        if (folder !== undefined) {
          await page.screenshot({
            path: `${folder}/handover-${screen.name}-${size.name}-${language}.png`,
            fullPage: true,
          });
        }
      });
    }
  }
}

test('a reviewer returns an item with the keyboard alone', async ({ page }) => {
  await serveHandover(page, 'en');
  let sent: unknown;
  await page.route(
    (url) => url.pathname.endsWith('/decisions'),
    async (route) => {
      sent = route.request().postDataJSON();
      await route.fulfill({ json: {} });
    },
  );
  await page.goto(`${root}/items/${ITEM.id}`);
  const back = page.getByRole('button', { name: 'Return for correction' });
  await back.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Comment').focus();
  await page.keyboard.type('Page four is missing.');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');

  await expect
    .poll(() => sent)
    .toEqual({ outcome: 'revise_and_resubmit', comment: 'Page four is missing.' });
});
