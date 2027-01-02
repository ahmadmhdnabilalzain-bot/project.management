import { expect, test, type Page } from '@playwright/test';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// A returned and resent bill as its reviewer sees it, over a fake API with synthetic records. With
// SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

const BASE = `/api/v1/projects/${PROJECT.projectId}/boq-bills`;
const SHOTS = process.env['SCREENSHOT_DIR'];
const BILL = '0190c7a1-0000-7000-8000-00000000b001';
const STEP = '0190c7a1-0000-7000-8000-00000000d001';

const line = (quantity: string) => ({
  id: '0190c7a1-0000-7000-8000-00000000c001',
  sectionId: null,
  sortNo: 1,
  itemNo: 'A.1',
  descriptionEn: 'Blinding concrete under footings, grade C20',
  descriptionAr: 'خرسانة نظافة تحت القواعد، رتبة C20',
  unit: 'm³',
  quantity,
  kind: 'measured',
  rowVersion: 1,
});

const DETAIL = {
  id: BILL,
  title: 'Substructure and frame',
  contractId: '0190c7a1-0000-7000-8000-00000000e001',
  revisionNo: 2,
  status: 'submitted',
  itemCount: 1,
  sections: [],
  actions: ['comment'],
  returned: null,
  openStep: {
    stepId: STEP,
    rowVersion: 1,
    outcomes: ['approved', 'approved_with_comments', 'revise_and_resubmit', 'rejected'],
  },
};

const COMMENT = {
  id: '0190c7a1-0000-7000-8000-00000000f001',
  onPrice: false,
  revisionNo: 1,
  itemId: line('14').id,
  itemNo: 'A.1',
  body: 'Check the quantity of blinding.',
  status: 'answered',
  answer: 'Measured again from the latest drawing.',
  actions: ['decide'],
  rowVersion: 2,
};

async function serve(page: Page, sent: unknown[]) {
  await fakeServer(page, {
    signedIn: true,
    permissions: ['boq:view', 'boq:review'],
    displayName: 'Mariam Haddad',
  });
  await page.route(
    (url) => url.pathname.includes('/workflow/steps/'),
    async (route) => {
      sent.push(route.request().postDataJSON());
      await route.fulfill({
        json: {
          id: STEP,
          key: 'consultantReview',
          status: 'decided',
          outcome: 'revise_and_resubmit',
          decidedAt: '2026-03-01T08:00:00.000Z',
          rowVersion: 2,
        },
      });
    },
  );
  await page.route(
    (url) => url.pathname.startsWith(BASE),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/items')) {
        return route.fulfill({ json: { items: [line('14')], nextAfter: null } });
      }
      if (path.endsWith('/measured')) return route.fulfill({ json: { items: [] } });
      if (path.endsWith('/comments')) return route.fulfill({ json: { comments: [COMMENT] } });
      if (path.endsWith('/comparison')) {
        return route.fulfill({
          json: {
            fromRevisionNo: 1,
            toRevisionNo: 2,
            changes: [{ change: 'changed', before: line('12.5'), after: line('14') }],
          },
        });
      }
      return route.fulfill({ json: DETAIL });
    },
  );
}

const WORDS = {
  en: {
    changes: 'Changes since the revision before',
    accept: 'Accept answer',
    decide: 'Decide',
    outcome: 'Decision',
    reason: 'Reason',
    record: 'Record decision',
  },
  ar: {
    changes: 'التغييرات منذ المراجعة السابقة',
    accept: 'قبول الرد',
    decide: 'اتخاذ القرار',
    outcome: 'القرار',
    reason: 'السبب',
    record: 'تسجيل القرار',
  },
} as const;

for (const language of ['en', 'ar'] as const) {
  const words = WORDS[language];
  for (const [size, viewport] of [
    ['wide', { width: 1280, height: 800 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    test(`a reviewer reads the changes and decides, ${language}, ${size}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
      const page = await context.newPage();
      const sent: unknown[] = [];
      await serve(page, sent);
      await page.goto(`/projects/${PROJECT.projectId}/boq/${BILL}`);
      if (language === 'ar') await switchToArabic(page);
      await expect(page.getByRole('heading', { name: words.changes })).toBeVisible();
      await expect(page.getByRole('button', { name: words.accept })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      if (SHOTS) {
        await page.screenshot({
          path: `${SHOTS}/boq-review-${language}-${size}.png`,
          fullPage: true,
        });
      }

      await page.getByRole('button', { name: words.decide, exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel(words.outcome).selectOption('revise_and_resubmit');
      await dialog.getByRole('button', { name: words.record }).click();
      expect(sent).toEqual([]);
      await dialog.getByLabel(words.reason).fill('Measure item A.1 again.');
      expect(await seriousViolations(page)).toEqual([]);
      await dialog.getByRole('button', { name: words.record }).click();
      await expect(dialog).toBeHidden();
      expect(sent).toEqual([
        { outcome: 'revise_and_resubmit', comment: 'Measure item A.1 again.' },
      ]);
      await context.close();
    });
  }
}
