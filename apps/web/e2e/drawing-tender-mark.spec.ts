import { expect, test } from '@playwright/test';
import { DETAIL, sheetPdf, ISSUED } from './drawing-data';
import { fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// Publishing a design drawing as issued for tender, over a fake API. That the marked drawing then
// enters a tender package is proven against the real API in `tendering-drawing-mark`.

const REVIEWED = {
  ...DETAIL,
  originatorOrgId: '',
  drawingType: 'detailed_design',
  currentRevision: null,
  revisions: DETAIL.revisions.slice(0, 1).map((revision) => ({
    ...revision,
    container: 'shared',
    publishedAt: null,
    actions: ['publish'],
  })),
};

const WORDS = {
  en: { open: /^Publish /, box: /Issue for tender/, confirm: 'Publish' },
  ar: { open: /^نشر /, box: /إصدار للمناقصة/, confirm: 'نشر' },
} as const;

for (const language of ['en', 'ar'] as const) {
  for (const size of [
    { name: 'phone', width: 390, height: 844 },
    { name: 'desktop', width: 1440, height: 900 },
  ]) {
    test(`a design drawing is published for tender (${language}, ${size.name})`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ viewport: size, locale: language });
      const page = await context.newPage();
      const pdf = await sheetPdf(browser, ISSUED);
      const server = await fakeServer(page, {
        signedIn: true,
        permissions: ['drawing:view', 'drawing:publish'],
        displayName: 'Mariam Haddad',
      });
      const detail = { ...REVIEWED, originatorOrgId: server.organisationId ?? '' };
      const sent: unknown[] = [];
      await page.route(
        (url) => url.pathname === '/e2e-sheet.pdf',
        (route) => route.fulfill({ contentType: 'application/pdf', body: pdf }),
      );
      await page.route(
        (url) => url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/drawings`),
        (route) => {
          const url = new URL(route.request().url());
          if (url.pathname.endsWith('/publish')) {
            sent.push(route.request().postDataJSON());
            return route.fulfill({ json: detail.revisions[0] });
          }
          if (url.pathname.endsWith('/file')) {
            return route.fulfill({
              json: {
                url: `${url.origin}/e2e-sheet.pdf`,
                expiresAt: '2026-12-22T12:00:00.000Z',
                filename: 'sheet.pdf',
                contentType: 'application/pdf',
              },
            });
          }
          return route.fulfill({ json: detail });
        },
      );

      await page.goto(`/projects/${PROJECT.projectId}/document-control/drawings/${detail.id}`);
      await page.getByRole('button', { name: WORDS[language].open }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('checkbox', { name: WORDS[language].box }).check();

      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      const shots = process.env['SCREENSHOT_DIR'];
      if (shots)
        await page.screenshot({ path: `${shots}/tender-mark-${language}-${size.name}.png` });
      await dialog.getByRole('button', { name: WORDS[language].confirm, exact: true }).click();

      await expect.poll(() => sent).toEqual([{ issueForTender: true }]);
      await context.close();
    });
  }
}
