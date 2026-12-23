import { expect, test, type Page } from '@playwright/test';
import { CHOICES, MEETINGS, meetingPage } from './meeting-data';
import { fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// The schedule, one meeting and its forms, over a fake API with synthetic records. With
// SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

type Answers = Parameters<typeof serveMeetings>[2];

async function serveMeetings(
  page: Page,
  language: 'en' | 'ar',
  answers: {
    readonly list?: 'empty' | 'forbidden' | 'broken' | 'slow';
    readonly page?: ReturnType<typeof meetingPage>;
  } = {},
) {
  await page.clock.setFixedTime('2026-12-23T06:00:00.000Z');
  await page.addInitScript((value) => {
    window.localStorage.setItem('pm.language', value);
  }, language);
  await fakeServer(page, {
    signedIn: true,
    permissions: ['meeting:view'],
    displayName: 'Mariam Haddad',
  });
  const base = `/api/v1/projects/${PROJECT.projectId}`;
  await page.route(
    (url) => url.pathname.startsWith(`${base}/meeting`),
    async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/meeting-choices')) return route.fulfill({ json: CHOICES });
      if (url.pathname !== `${base}/meetings`) {
        return route.fulfill({ json: answers.page ?? meetingPage() });
      }
      if (answers.list === 'slow') return new Promise<void>(() => undefined);
      if (answers.list === 'forbidden' || answers.list === 'broken') {
        const status = answers.list === 'forbidden' ? 403 : 500;
        return route.fulfill({
          status,
          contentType: 'application/problem+json',
          json: {
            type: 'about:blank',
            title: 'Refused',
            status,
            code: status === 403 ? 'FORBIDDEN' : 'INTERNAL_ERROR',
            requestId: 'req-e2e',
          },
        });
      }
      const items = answers.list === 'empty' ? [] : MEETINGS;
      return route.fulfill({ json: { items, nextCursor: null, canCreate: true } });
    },
  );
}

const schedule = `/projects/${PROJECT.projectId}/meetings`;
const one = `${schedule}/${meetingPage().id}`;

const widths = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

const held = meetingPage({
  status: 'in_progress',
  actions: ['recordAttendance', 'close', 'endSeries'],
});

const screens: readonly {
  name: string;
  path: string;
  answers?: Answers;
  then?: (page: Page, language: 'en' | 'ar') => Promise<void>;
}[] = [
  { name: 'schedule', path: schedule },
  { name: 'schedule-empty', path: schedule, answers: { list: 'empty' } },
  { name: 'schedule-no-access', path: schedule, answers: { list: 'forbidden' } },
  { name: 'schedule-error', path: schedule, answers: { list: 'broken' } },
  { name: 'schedule-loading', path: schedule, answers: { list: 'slow' } },
  { name: 'meeting', path: one },
  { name: 'meeting-running', path: one, answers: { page: held } },
  {
    name: 'meeting-cancelled',
    path: one,
    answers: {
      page: meetingPage({
        status: 'cancelled',
        cancelReason: 'Public holiday moved',
        actions: [],
        seriesStatus: 'ended',
      }),
    },
  },
  {
    name: 'new-series',
    path: schedule,
    then: async (page, language) => {
      const label = language === 'en' ? 'New meeting series' : 'سلسلة اجتماعات جديدة';
      await page.getByRole('button', { name: label }).click();
      await page.getByRole('checkbox').first().waitFor();
      const create = language === 'en' ? 'Create series' : 'إنشاء السلسلة';
      await page.getByRole('button', { name: create }).click();
    },
  },
  {
    name: 'move-meeting',
    path: one,
    then: async (page, language) => {
      await page.getByRole('button', { name: language === 'en' ? 'Move' : 'نقل الموعد' }).click();
      await page.getByRole('dialog').waitFor();
    },
  },
];

for (const language of ['en', 'ar'] as const) {
  for (const { name, width, height } of widths) {
    for (const screen of screens) {
      test(`${screen.name} in ${language} on a ${name}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await serveMeetings(page, language, screen.answers);
        await page.goto(screen.path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        if (screen.answers?.list !== 'slow') {
          await page.waitForLoadState('networkidle');
        }
        // A failed read is retried before it is reported.
        if (screen.answers?.list === 'broken') {
          await expect(page.getByRole('alert')).toBeVisible({ timeout: 20_000 });
        }
        await screen.then?.(page, language);

        await expect(page.locator('html')).toHaveAttribute(
          'dir',
          language === 'ar' ? 'rtl' : 'ltr',
        );
        expect(await seriousViolations(page)).toEqual([]);
        expect(await outsideTheViewport(page)).toEqual([]);
        const directory = process.env['SCREENSHOT_DIR'];
        if (directory) {
          await page.screenshot({
            path: `${directory}/${screen.name}-${language}-${name}.png`,
            fullPage: !screen.then,
          });
        }
      });
    }
  }
}
