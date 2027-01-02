import { expect, test, type Page } from '@playwright/test';
import { actionDetail, actionItem } from '../src/test/fake-meeting-actions';
import { fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// The actions page, one action and the check dialog, over a fake API with synthetic records.
// With SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

const ACTIONS = [
  actionItem(),
  actionItem({
    id: '0190c7a1-0000-7000-8000-00000000b002',
    ref: 'MOM-MT1-GB-PRG-0001-A02',
    textEn: 'Submit the revised shop drawing of the curtain wall with the anchor calculation',
    textAr: 'تقديم المخطط التنفيذي المعدل للجدار الساتر مع حساب المثبتات',
    status: 'reported_done',
    flagged: true,
    overdue: true,
  }),
];

const DETAIL = actionDetail({
  flagged: true,
  checks: [
    {
      result: 'partly',
      note: 'Only the drawing is in',
      checkDate: '2027-01-08',
      nextCheckOn: '2027-01-15',
      meetingId: null,
      organisationName: { nameEn: 'Harbour Consult', nameAr: 'ميناء للاستشارات' },
      at: '2027-01-08T06:00:00.000Z',
    },
  ],
  history: [
    {
      kind: 'flagged',
      note: 'Only the drawing is in',
      organisationName: { nameEn: 'Harbour Consult', nameAr: 'ميناء للاستشارات' },
      at: '2027-01-08T06:00:00.000Z',
      selfChecked: false,
      changes: null,
    },
  ],
  actions: ['reportDone', 'check'],
});

async function serveActions(page: Page, language: 'en' | 'ar') {
  await page.addInitScript((value) => {
    window.localStorage.setItem('pm.language', value);
  }, language);
  await fakeServer(page, {
    signedIn: true,
    permissions: ['meeting_action:view'],
    displayName: 'Mariam Haddad',
  });
  const base = `/api/v1/projects/${PROJECT.projectId}/meeting-actions`;
  await page.route(
    (url) => url.pathname.startsWith(base),
    (route) =>
      route.fulfill({
        json:
          new URL(route.request().url()).pathname === base
            ? { items: ACTIONS, nextCursor: null }
            : DETAIL,
      }),
  );
}

const list = `/projects/${PROJECT.projectId}/meeting-actions`;
const one = `${list}/${actionItem().id}`;
const CHECK = { en: 'Record a check', ar: 'تسجيل تحقق' } as const;

for (const language of ['en', 'ar'] as const) {
  for (const { name, width, height } of [
    { name: 'phone', width: 390, height: 844 },
    { name: 'desktop', width: 1440, height: 900 },
  ]) {
    for (const screen of ['actions', 'action', 'check-dialog'] as const) {
      test(`${screen} in ${language} on a ${name}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await serveActions(page, language);
        await page.goto(screen === 'actions' ? list : one);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await page.waitForLoadState('networkidle');
        if (screen === 'check-dialog') {
          // Reached and opened by keyboard alone.
          await page.getByRole('button', { name: CHECK[language] }).focus();
          await page.keyboard.press('Enter');
          await page.getByRole('dialog').getByRole('combobox').selectOption('partly');
        }

        await expect(page.locator('html')).toHaveAttribute(
          'dir',
          language === 'ar' ? 'rtl' : 'ltr',
        );
        expect(await seriousViolations(page)).toEqual([]);
        expect(await outsideTheViewport(page)).toEqual([]);
        const directory = process.env['SCREENSHOT_DIR'];
        if (directory) {
          await page.screenshot({
            path: `${directory}/${screen}-${language}-${name}.png`,
            fullPage: screen !== 'check-dialog',
          });
        }
      });
    }
  }
}
