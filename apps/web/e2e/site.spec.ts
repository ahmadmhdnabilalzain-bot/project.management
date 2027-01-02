import type { SiteSettingsResponse, WeatherEntryResponse } from '@pm/contracts';
import { expect, test, type Page } from '@playwright/test';
import { COMPANY, fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// The site's weather and reporting settings, over a fake API with synthetic records. With
// SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

const SETTINGS: SiteSettingsResponse = {
  projectId: PROJECT.projectId,
  mayChange: true,
  severalMainContractors: false,
  timeZone: 'Asia/Dubai',
  submitDueTime: '18:00',
  overdueAlertTime: '20:00',
  reviewWorkingDays: 1,
  countersignWorkingDays: 2,
  lockWorkingDays: 3,
  backfillWorkingDays: 3,
  geofenceBufferM: 100,
  timeSkewMinutes: 10,
  dsrGranularity: 'site',
  requiredReporterOrgIds: [],
  weatherProviderKey: 'manual',
  weatherStationId: null,
  maxStationDistanceM: 25_000,
  rowVersion: 1,
};

/** Twenty winter days typed on site, two of them windy and dusty. */
const ENTRIES: WeatherEntryResponse[] = Array.from({ length: 20 }, (_, index) => {
  const day = index + 1;
  const windy = day === 9 || day === 17;
  return {
    date: `2026-12-${String(day).padStart(2, '0')}`,
    organisationId: COMPANY.organisationId,
    basis: 'manual',
    temperatureMinC: 18 + (day % 3),
    temperatureMaxC: 27 + (day % 4),
    humidityMaxPct: 60 + (day % 9),
    windMaxKmh: windy ? 46 : 14 + (day % 7),
    rainMm: day === 12 ? 4 : null,
    events: windy ? ['sandstorm'] : day === 12 ? ['rain'] : [],
    reason: 'Seen on site.',
    rowVersion: 1,
    superseded: false,
    recordedBy: '0190c7a1-0000-7000-8000-000000000003',
    recordedAt: '2026-12-20T10:00:00.000Z',
  };
});

async function serve(page: Page) {
  await page.clock.setFixedTime('2026-12-23T06:00:00.000Z');
  await fakeServer(page, {
    signedIn: true,
    permissions: ['dsr:view', 'dsr:edit', 'project:edit_site_settings'],
    displayName: 'Mariam Haddad',
  });
  const base = `/api/v1/projects/${PROJECT.projectId}`;
  await page.route(
    (url) => url.pathname.startsWith(`${base}/site-`) || url.pathname.startsWith(`${base}/weather`),
    (route) => {
      const path = new URL(route.request().url()).pathname.slice(base.length);
      if (path.startsWith('/site-settings')) return route.fulfill({ json: SETTINGS });
      if (path === '/site-companies') {
        const company = {
          organisationId: COMPANY.organisationId,
          nameEn: COMPANY.name,
          nameAr: 'الخليج للبناء',
          canReport: true,
        };
        return route.fulfill({ json: { items: [company] } });
      }
      const common = { timeZone: 'Asia/Dubai' };
      return route.fulfill({
        json:
          path === '/weather-observations'
            ? { ...common, items: [], daysWithoutReadings: [], nextCursor: null }
            : { ...common, items: ENTRIES, daysWithoutEntries: [] },
      });
    },
  );
}

const base = `/projects/${PROJECT.projectId}/site`;
const screens = [
  { name: 'weather', path: `${base}/weather?heat=30&wind=40&dust=true`, ready: 'table' },
  { name: 'settings', path: `${base}/settings`, ready: 'dl' },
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
const RAW = /(weather|entry|settings|event)\.[a-z]|sandstorm|dsr[A-Z]/;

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
            await expect(page.getByRole('main').locator(screen.ready).first()).toBeVisible();
            if (screen.name === 'weather') await expect(page.locator('tbody tr')).toHaveCount(23);
            expect(await page.getByRole('main').innerText()).not.toMatch(RAW);
            await expectSound(page);
            await picture(page, `${screen.name}-${language}-${scheme}-${String(width)}`);
          });
        }

        test('the settings form: accessible and fits', async ({ page }) => {
          await serve(page);
          await page.goto(screens[1]?.path ?? base);
          await page
            .getByRole('button', { name: /^(Change the settings|تغيير الإعدادات)$/ })
            .click();
          await expect(page.locator('main form')).toBeVisible();
          await expectSound(page);
          await picture(page, `settings-form-${language}-${scheme}-${String(width)}`);
        });
      });
    }
  }
}
