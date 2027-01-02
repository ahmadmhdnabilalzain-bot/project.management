import type { AttachmentResponse, SubmittalDetail } from '@pm/contracts';
import { expect, test, type Page } from '@playwright/test';
import { ISSUED, sheetPdf } from './drawing-data';
import { FILES, submittals } from './submittal-data';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  servePrecheck,
} from './support';

// The answer of a submittal: the returned drawing with the consultant's stamp, over a fake API
// with synthetic records. With SCREENSHOT_DIR set, the same run also writes pictures.

const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const [UPLOAD] = FILES;
const STAMPED = id('0b010');
const SHEET = id('0c010');

let pdfs: Record<string, Buffer>;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await page.setContent(`<style>@page{size:A4;margin:18mm}body{font:11pt sans-serif;color:#14181e}
    h1{font-size:20pt;margin:0 0 4mm}td{border:1px solid #888;padding:2mm 4mm}table{border-collapse:collapse;width:100%}</style>
    <h1>Submittal review sheet</h1><p>Marina Tower (demo) · MT-SHD-AR-021 · Revision 1</p>
    <table><tr><td>Outcome</td><td>C · Revise and resubmit</td></tr><tr><td>Reviewed by</td><td>Gulf Design</td></tr>
    <tr><td>Date</td><td>20 Dec 2026</td></tr></table>
    <h2>Comments</h2><p>1. Move the accessible cubicle door to open outwards and resubmit.</p>`);
  const reviewSheet = await page.pdf({ preferCSSPageSize: true });
  await page.close();
  pdfs = {
    [UPLOAD?.id ?? '']: await sheetPdf(browser, ISSUED),
    [STAMPED]: await sheetPdf(browser, {
      ...ISSUED,
      stamp: { code: 'C', words: 'REVISE AND RESUBMIT', date: '20 DEC 2026' },
    }),
    [SHEET]: reviewSheet,
  };
});

type State = 'ready' | 'preparing' | 'failed';

function answered(language: 'en' | 'ar', state: State): SubmittalDetail {
  const [base] = submittals(language);
  if (!base) throw new Error('No record.');
  const step = base.reviewSteps[1];
  if (!step) throw new Error('No step.');
  const document = (attachmentId: string, filename: string) => ({
    revisionId: base.revisionId,
    revisionNo: 1,
    stepId: step.stepId,
    organisationId: step.organisationId ?? '',
    organisationName: step.organisationName ?? '',
    state,
    file: state === 'ready' ? { attachmentId, filename } : null,
  });
  return {
    ...base,
    state: 'returned',
    outcome: 'revise_and_resubmit',
    outcomeCode: 'C',
    actions: ['startRevision', 'withdraw'],
    reviewSteps: base.reviewSteps.map((entry) =>
      entry.stepId === step.stepId
        ? {
            ...entry,
            status: 'decided',
            choices: [],
            outcome: 'revise_and_resubmit',
            outcomeCode: 'C',
            comment:
              language === 'ar'
                ? 'يُعدّل باب المقصورة المخصصة لذوي الإعاقة ليُفتح إلى الخارج ثم يُعاد التقديم.'
                : 'Move the accessible cubicle door to open outwards and resubmit.',
            decidedAt:
              state === 'preparing' ? '2026-12-23T05:59:40.000Z' : '2026-12-20T06:00:00.000Z',
          }
        : entry,
    ),
    reviewSheets: [document(SHEET, 'MT-SHD-AR-021 review sheet.pdf')],
    stampedFiles: [
      {
        ...document(STAMPED, 'MT-SHD-AR-021 level 5 layout (reviewed).pdf'),
        sourceAttachmentId: UPLOAD?.id ?? '',
      },
    ],
    revisions: base.revisions.map((revision) => ({
      ...revision,
      state: 'returned',
      outcome: 'revise_and_resubmit',
      outcomeCode: 'C',
    })),
  };
}

async function open(page: Page, language: 'en' | 'ar', state: State) {
  const record = answered(language, state);
  const files: readonly AttachmentResponse[] = [...FILES];
  await page.clock.setFixedTime('2026-12-23T06:00:00.000Z');
  await fakeServer(page, {
    signedIn: true,
    permissions: ['submittal:view', 'submittal:create'],
    displayName: 'Mariam Haddad',
  });
  await page.route(
    (url) => url.pathname.startsWith('/e2e-file-'),
    (route) => {
      const fileId = new URL(route.request().url()).pathname.slice('/e2e-file-'.length);
      return route.fulfill({ body: pdfs[fileId] ?? '', contentType: 'application/pdf' });
    },
  );
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/attachments`),
    (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/download')) {
        const fileId = url.pathname.split('/').at(-2) ?? '';
        const download = {
          url: new URL(`/e2e-file-${fileId}`, url).href,
          method: 'GET',
          headers: {},
          expiresAt: '2099-01-01T00:00:00.000Z',
        };
        return route.fulfill({ json: { filename: 'file.pdf', download } });
      }
      const recordId = url.searchParams.get('recordId');
      return route.fulfill({
        json: { items: files.filter((file) => file.recordId === recordId), nextCursor: null },
      });
    },
  );
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/submittals`),
    (route) => route.fulfill({ json: record }),
  );
  await servePrecheck(page);
  await page.goto(`/projects/${PROJECT.projectId}/document-control/submittals/${record.id}`);
  await expect(page.locator('html')).toHaveAttribute('dir', language === 'ar' ? 'rtl' : 'ltr');
}

const sizes = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'laptop', width: 1440, height: 900 },
  { name: 'projector', width: 1920, height: 1080 },
] as const;

const shots = process.env['SCREENSHOT_DIR'];

async function drawn(page: Page) {
  const canvas = page.getByRole('img', { name: /MT-SHD-AR-021/ });
  await expect(canvas).toBeVisible();
  await expect
    .poll(() => canvas.evaluate((el: HTMLCanvasElement) => el.width))
    .toBeGreaterThan(300);
}

async function expectSound(page: Page, name: string) {
  expect(await seriousViolations(page)).toEqual([]);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  expect(await outsideTheViewport(page)).toEqual([]);
  if (!shots) return;
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${shots}/${name}.png` });
  await page.screenshot({ path: `${shots}/${name}-full.png`, fullPage: true });
}

for (const language of ['en', 'ar'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    for (const size of sizes) {
      test.describe(`${language}, ${scheme}, ${size.name}`, () => {
        test.use({
          viewport: { width: size.width, height: size.height },
          locale: language,
          colorScheme: scheme,
        });
        const suffix = `${language}-${scheme}-${size.name}`;

        test('a returned drawing: accessible and fits', async ({ page }) => {
          await open(page, language, 'ready');
          if (size.name !== 'phone') await drawn(page);
          else await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          await expect(page.getByRole('region', { name: /1/ }).first()).toBeVisible();
          await expectSound(page, `answer-${suffix}`);
        });

        // The other states differ only inside the card: the narrowest and the demo's screen do.
        const states = size.name === 'phone' || size.name === 'laptop';
        for (const state of states ? (['preparing', 'failed'] as const) : []) {
          test(`documents ${state}: accessible and fits`, async ({ page }) => {
            await open(page, language, state);
            await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
            if (size.name !== 'phone') await drawn(page);
            await expectSound(page, `answer-${state}-${suffix}`);
          });
        }
      });
    }
  }
}

test.use({ viewport: { width: 1440, height: 900 } });

test('the keyboard reaches the views, and the review sheet opens', async ({ page }) => {
  await open(page, 'en', 'ready');
  await drawn(page);
  const views = page.getByRole('group', { name: 'Show in the viewer' });
  await views.getByRole('button', { name: 'Stamped drawing' }).focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(views.getByRole('button', { name: 'Review sheet' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(views.getByRole('button', { name: 'Review sheet' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('img', { name: /review sheet/ })).toBeVisible();
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save stamped drawing' }).click();
  await saved;
});
