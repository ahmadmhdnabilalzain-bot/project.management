import { expect, test, type Page } from '@playwright/test';
import { id, ROWS } from './drawing-data';
import { progress, register } from './overview-data';
import { COMPANY, fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// The front page of a project over a fake API with synthetic records. With SCREENSHOT_DIR set,
// the same run also writes the pictures used in the pull request.

const shots = process.env['SCREENSHOT_DIR'];
const OURS = COMPANY.organisationId;

const SEATS = {
  developer: 'developer',
  consultant: 'lead_consultant',
  contractor: 'main_contractor',
} as const;

async function serve(page: Page, language: 'en' | 'ar', side: keyof typeof SEATS = 'developer') {
  const records = register(language);
  await page.clock.setFixedTime('2026-12-23T06:00:00.000Z');
  await fakeServer(page, {
    signedIn: true,
    permissions: [
      'submittal:view',
      'submittal:create',
      'drawing:view',
      'progress:view',
      'project_stage:view',
      'contract:view',
      'meeting:view',
    ],
    displayName: 'Mariam Haddad',
  });
  await page.route(
    (url) => url.pathname === `/api/auth/projects/${PROJECT.projectId}`,
    (route) =>
      route.fulfill({
        json: {
          ...PROJECT,
          partyType: SEATS[side],
          organisationId: OURS,
          permissions: [
            'submittal:view',
            'submittal:create',
            'drawing:view',
            'progress:view',
            'project_stage:view',
            'contract:view',
            'meeting:view',
          ],
        },
      }),
  );
  const base = `/api/v1/projects/${PROJECT.projectId}`;
  await page.route(
    (url) => url.pathname === `${base}/submittals`,
    (route) => {
      const url = new URL(route.request().url());
      const data =
        url.searchParams.get('filter[waitingOn]') === 'me'
          ? records.filter((one) =>
              one.reviewSteps.some((s) => s.status === 'open' && s.organisationId === OURS),
            )
          : records;
      return route.fulfill({ json: { data, page: { limit: 200, nextCursor: null } } });
    },
  );
  await page.route(
    (url) => url.pathname === `${base}/drawings`,
    (route) => route.fulfill({ json: { data: ROWS, page: { limit: 200, nextCursor: null } } }),
  );
  await page.route(
    (url) => url.pathname === `${base}/meetings`,
    (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: id('0b001'),
              seriesId: id('0b000'),
              ref: 'MT-MOM-012',
              sequenceNo: 12,
              date: '2026-12-16',
              scheduledAt: '2026-12-16T06:00:00.000Z',
              status: 'held',
              needsMove: false,
              cancelReason: null,
              venueText: null,
              onlineLink: null,
              chairOrganisationId: OURS,
              rowVersion: 1,
            },
          ],
          nextCursor: null,
        },
      }),
  );
  await page.route(
    (url) => url.pathname === `${base}/stage`,
    (route) =>
      route.fulfill({
        json: {
          stage: 'construction',
          submissionsOpen: true,
          earlyWorks: false,
          mayOpen: false,
          mayMarkEarlyWorks: false,
        },
      }),
  );
  await page.route(
    (url) => url.pathname === `${base}/contract-dates`,
    (route) =>
      route.fulfill({
        json: {
          contractId: '0190c7a1-0000-7000-8000-00000000e001',
          lastSeq: 1,
          initialCompletionDate: '2028-06-30',
          currentCompletionDate: '2028-06-30',
          adjustments: [],
        },
      }),
  );
  await page.route(
    (url) => url.pathname === `${base}/progress/overview`,
    (route) => route.fulfill({ json: progress(language) }),
  );
}

const sizes = [
  { name: 'laptop', width: 1440, height: 900 },
  { name: 'projector', width: 1920, height: 1080 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'phone', width: 390, height: 844 },
] as const;

for (const language of ['en', 'ar'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    for (const size of sizes) {
      test.describe(`${language}, ${scheme}, ${size.name}`, () => {
        test.use({
          viewport: { width: size.width, height: size.height },
          locale: language,
          colorScheme: scheme,
        });

        test('project overview: accessible and no sideways scroll', async ({ page }) => {
          await serve(page, language);
          await page.goto(`/projects/${PROJECT.projectId}`);
          await expect(page.locator('html')).toHaveAttribute(
            'dir',
            language === 'ar' ? 'rtl' : 'ltr',
          );
          await expect(page.locator('main table tbody tr').first()).toBeVisible();
          expect(await seriousViolations(page)).toEqual([]);
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          );
          expect(overflow).toBeLessThanOrEqual(0);
          expect(await outsideTheViewport(page)).toEqual([]);
          if (!shots) return;
          await page.mouse.move(0, 0);
          await page.screenshot({
            path: `${shots}/overview-${language}-${scheme}-${size.name}.png`,
            fullPage: true,
          });
        });
      });
    }
  }
  for (const side of ['consultant', 'contractor'] as const) {
    test.describe(`${side}, ${language}`, () => {
      test.use({ viewport: { width: 1440, height: 900 }, locale: language });

      test('its own front page: accessible and nothing outside', async ({ page }) => {
        await serve(page, language, side);
        await page.goto(`/projects/${PROJECT.projectId}`);
        await expect(page.locator('main table tbody tr').first()).toBeVisible();
        expect(await seriousViolations(page)).toEqual([]);
        expect(await outsideTheViewport(page)).toEqual([]);
        if (!shots) return;
        await page.mouse.move(0, 0);
        await page.screenshot({
          path: `${shots}/overview-${side}-${language}.png`,
          fullPage: true,
        });
      });
    });
  }
}

test('a figure opens its list, by keyboard too', async ({ page }) => {
  await serve(page, 'en');
  await page.goto(`/projects/${PROJECT.projectId}`);
  const late = page.getByRole('link', { name: /Late with others/ });
  await late.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Delays: who has to act' })).toBeFocused();
  await page.getByRole('link', { name: /Submittals in review/ }).click();
  await expect(page).toHaveURL(/state=submitted%2Cin_review|state=submitted,in_review/);
});
