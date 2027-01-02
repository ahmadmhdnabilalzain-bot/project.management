import type { SubmissionPlanItem } from '@pm/contracts';
import { expect, test, type Page } from '@playwright/test';
import { id } from './drawing-data';
import {
  COMPANY,
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// The submission schedule over a fake API with synthetic data, on a phone and on a desktop, in
// both languages. With SCREENSHOT_DIR set, the run also writes the pictures.

const shots = process.env['SCREENSHOT_DIR'];
const PAGE = `/projects/${PROJECT.projectId}/document-control/submission-plan`;

const item = (seq: number, changes: Partial<SubmissionPlanItem>): SubmissionPlanItem => ({
  id: id(`05c0${String(seq)}`),
  kind: 'mas',
  titleEn: 'Addressable smoke detectors and bases, all floors',
  titleAr: 'كواشف الدخان المعنونة وقواعدها لجميع الطوابق',
  systemId: id('05d01'),
  systemCode: 'FA-1',
  responsibleOrgId: COMPANY.organisationId,
  responsibleName: COMPANY.name,
  subcontractorOrgId: id('0000c'),
  subcontractorName: 'Cool Air Works',
  plannedSubmitDate: '2027-03-10',
  reviewDays: 14,
  leadTimeDays: 50,
  requiredOnSiteDate: '2027-05-20',
  latestSubmitDate: '2027-03-03',
  plannedTooLate: true,
  submittalId: null,
  status: 'planned',
  progress: 'late',
  mayEdit: true,
  rowVersion: 1,
  ...changes,
});

const ROWS = [
  item(1, {}),
  item(2, {
    kind: 'method_statement',
    titleEn: 'Lifting of the roof plant',
    titleAr: 'رفع معدات السطح',
    plannedTooLate: false,
    progress: 'due_soon',
  }),
  item(3, {
    titleEn: 'Chilled water pumps',
    titleAr: 'مضخات الماء المبرد',
    plannedTooLate: false,
    progress: 'submitted',
  }),
];

async function serve(page: Page) {
  await fakeServer(page, {
    signedIn: true,
    permissions: ['submission_plan:view', 'submission_plan:edit'],
  });
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/submission-plan`),
    (route) =>
      route.fulfill({
        json: route.request().url().endsWith('/choices')
          ? { systems: [{ id: id('05d01'), code: 'FA-1' }], subcontractors: [] }
          : { data: ROWS, mayAdd: true },
      }),
  );
}

const picture = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/schedule-${name}.png`, fullPage: true });
};

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const size of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const) {
  test.describe(`the submission schedule on a ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('fits the window in both languages and opens its form', async ({ page }) => {
      await serve(page);
      await page.goto(PAGE);
      await expect(page.getByText('Lifting of the roof plant')).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      expect(await outsideTheViewport(page)).toEqual([]);
      await picture(page, size.name);

      await page.getByRole('button', { name: 'Add to the schedule' }).click();
      await expect(page.getByRole('dialog', { name: 'Add to the schedule' })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      await picture(page, `${size.name}-form`);
      await page.keyboard.press('Escape');

      await switchToArabic(page);
      await expect(page.getByText('رفع معدات السطح')).toBeVisible();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      expect(await outsideTheViewport(page)).toEqual([]);
      await picture(page, `${size.name}-arabic`);
    });
  });
}
