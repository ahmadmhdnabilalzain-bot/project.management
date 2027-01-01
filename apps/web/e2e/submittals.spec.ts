import { expect, test, type Page } from '@playwright/test';
import { ISSUED, sheetPdf } from './drawing-data';
import type { PrecheckReport, SubmittalDetail } from '@pm/contracts';
import { FILES, LOCATIONS, submittals, TOWER_LOCATION_ID } from './submittal-data';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  servePrecheck,
} from './support';

// The submittal register and one submittal, over a fake API with synthetic records. With
// SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

const SHEET_URL = '/e2e-sheet.pdf';
const PACKAGES = [
  {
    id: '0190c7a1-0000-7000-8000-00000000b001',
    code: 'AR-05',
    nameEn: 'Level 5 finishes',
    nameAr: 'تشطيبات الطابق الخامس',
    parents: [{ code: 'AR', nameEn: 'Architecture', nameAr: 'الأعمال المعمارية' }],
  },
];
let sheet: Buffer;

test.beforeAll(async ({ browser }) => {
  sheet = await sheetPdf(browser, ISSUED);
});

async function serveSubmittals(page: Page, language: 'en' | 'ar', records = submittals(language)) {
  // The waits and due dates are counted from today, so today stands still for the pictures.
  await page.clock.setFixedTime('2026-12-23T06:00:00.000Z');
  await fakeServer(page, {
    signedIn: true,
    permissions: ['submittal:view', 'submittal:create'],
    displayName: 'Mariam Haddad',
  });
  await page.route(
    (url) => url.pathname.endsWith('/submittal-work-packages'),
    (route) => route.fulfill({ json: { data: PACKAGES, page: { limit: 200, nextCursor: null } } }),
  );
  await page.route(
    (url) => url.pathname === `/api/v1/projects/${PROJECT.projectId}/locations`,
    (route) => route.fulfill({ json: { data: LOCATIONS, page: { limit: 500, nextCursor: null } } }),
  );
  await page.route(
    (url) => url.pathname === SHEET_URL,
    (route) => route.fulfill({ body: sheet, contentType: 'application/pdf' }),
  );
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/attachments`),
    (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/download')) {
        const download = {
          url: new URL(SHEET_URL, url).href,
          method: 'GET',
          headers: {},
          expiresAt: '2099-01-01T00:00:00.000Z',
        };
        return route.fulfill({ json: { filename: FILES[0]?.filename, download } });
      }
      const recordId = url.searchParams.get('recordId');
      return route.fulfill({
        json: { items: FILES.filter((file) => file.recordId === recordId), nextCursor: null },
      });
    },
  );
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/submittals`),
    (route) => {
      const url = new URL(route.request().url());
      const one = records.find((record) => url.pathname.endsWith(`/${record.id}`));
      const data =
        url.searchParams.get('filter[waitingOn]') === 'me'
          ? records.filter((record) => record.reviewSteps.some((step) => step.status === 'open'))
          : records;
      return route.fulfill({ json: one ?? { data, page: { limit: 50, nextCursor: null } } });
    },
  );
  await servePrecheck(page);
}

const register = `/projects/${PROJECT.projectId}/document-control/submittals`;
const [TO_DECIDE, , DRAFT] = submittals('en');
const screens = [
  { name: 'submittals', path: register, ready: /MT-MAS-AR-014/ },
  { name: 'submittals-all', path: `${register}?view=all`, ready: /MT-MAS-AR-014/ },
  { name: 'submittal-review', path: `${register}/${TO_DECIDE?.id ?? ''}`, ready: /./ },
  { name: 'submittal-draft', path: `${register}/${DRAFT?.id ?? ''}`, ready: /./ },
] as const;

const widths = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

const shots = process.env['SCREENSHOT_DIR'];

/** Accessible, nothing cut off and no sideways scroll. */
async function expectSound(page: Page) {
  expect(await seriousViolations(page)).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(await outsideTheViewport(page)).toEqual([]);
  expect(await imitatedWeights(page)).toEqual([]);
}

/** Only 400 and 500 are bundled: a browser draws anything heavier by smearing the letters. */
const imitatedWeights = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('body *')]
      .filter(
        (element) =>
          [...element.childNodes].some(
            (child) => child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').trim(),
          ) && Number(getComputedStyle(element).fontWeight) > 500,
      )
      .map((element) => `${element.tagName}: ${element.textContent.trim()}`),
  );

/** On a phone the sheet is drawn when asked for; elsewhere it is there, beside the decision. */
async function sheetDrawn(page: Page, size: string) {
  if (size === 'phone') await page.locator('main button', { hasText: /MT-SHD-AR-021/ }).click();
  const canvas = page.getByRole('img', { name: /MT-SHD-AR-021/ });
  await expect(canvas).toBeVisible();
  await expect
    .poll(() => canvas.evaluate((el: HTMLCanvasElement) => el.width))
    .toBeGreaterThan(300);
}

async function picture(page: Page, name: string) {
  if (!shots) return;
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

for (const language of ['en', 'ar'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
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
            await serveSubmittals(page, language);
            await page.goto(screen.path);
            await expect(page.locator('html')).toHaveAttribute(
              'dir',
              language === 'ar' ? 'rtl' : 'ltr',
            );
            await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
            await expect(page.getByText(screen.ready).first()).toBeVisible();
            if (screen.name === 'submittal-review') await sheetDrawn(page, size.name);
            await expectSound(page);
            await picture(page, `${screen.name}-${language}-${scheme}-${size.name}`);
          });
        }

        if (size.name === 'desktop') {
          test('the drawing sits beside the decision', async ({ page }) => {
            await serveSubmittals(page, language);
            await page.goto(screens[2].path);
            await sheetDrawn(page, size.name);
            const drawing = await page.getByRole('img', { name: /MT-SHD-AR-021/ }).boundingBox();
            const decision = await page.getByRole('radio').first().boundingBox();
            if (!drawing || !decision) throw new Error('Both must be on screen.');
            const [left, right] = language === 'ar' ? [decision, drawing] : [drawing, decision];
            expect(left.x).toBeLessThan(right.x);
            expect(decision.y).toBeLessThan(drawing.y + drawing.height);

            // The first file follows its heading as closely as other cards' content follows theirs.
            const heading = page.locator('main h2', { hasText: /^(Files|الملفات)$/ });
            const first = heading.locator('~ ul li').first().locator('span').first();
            const [above, below] = [await heading.boundingBox(), await first.boundingBox()];
            if (!above || !below) throw new Error('The files card must show a file.');
            expect(below.y - above.y - above.height).toBeLessThanOrEqual(16);
          });
        }

        test('choosing a code that needs a reason: accessible and fits', async ({ page }) => {
          await serveSubmittals(page, language);
          await page.goto(screens[2].path);
          await page.getByRole('radio', { name: /^C · / }).check();
          await expect(page.getByRole('textbox')).toBeVisible();
          await expectSound(page);
          await picture(page, `submittal-reason-${language}-${scheme}-${size.name}`);
        });

        if (size.name !== 'tablet') {
          test('a draft says why it cannot be sent yet and names its package', async ({ page }) => {
            await serveSubmittals(page, language);
            await page.goto(screens[3].path);
            const why = page.getByText(
              language === 'ar' ? /ما زال أحد الملفات/ : /A file is still being prepared/,
            );
            await expect(why).toBeVisible();
            await expect(
              page.getByRole('button', { name: language === 'ar' ? 'تقديم' : 'Submit' }),
            ).toHaveAccessibleDescription((await why.textContent()) ?? '');
            await expect(
              page.getByText(
                language === 'ar' ? 'قيد الإعداد للمراجعة' : 'Being prepared for review',
                { exact: true },
              ),
            ).toHaveCount(1);
            await expect(
              page.getByText(
                language === 'ar' ? 'AR-05 · تشطيبات الطابق الخامس' : 'AR-05 · Level 5 finishes',
              ),
            ).toBeVisible();
            await expectSound(page);
            await picture(page, `submittal-waits-${language}-${scheme}-${size.name}`);
          });
        }

        test('the draft form: accessible and fits', async ({ page }) => {
          await serveSubmittals(page, language);
          await page.goto(register);
          await page.getByRole('button', { name: /^(New submittal|تقديم جديد)$/ }).click();
          await page.getByRole('dialog').getByRole('combobox').first().selectOption('shop_drawing');
          await expect(
            page.getByRole('dialog').getByRole('option', { name: /AR-05/ }),
          ).toBeAttached();
          await expectSound(page);
          await picture(page, `submittal-form-${language}-${scheme}-${size.name}`);
        });
      });
    }
  }
}

const METHOD = {
  en: { save: 'Save', title: /^Title.*English/ },
  ar: { save: 'حفظ', title: 'العنوان بالإنجليزية' },
} as const;

for (const language of ['en', 'ar'] as const) {
  for (const size of [widths[0], widths[2]]) {
    test.describe(`${language}, ${size.name}, a method statement`, () => {
      test.use({
        viewport: { width: size.width, height: size.height },
        locale: language,
        deviceScaleFactor: 2,
      });

      test('is raised against an activity, with its own fields', async ({ page }) => {
        await serveSubmittals(page, language);
        await page.goto(register);
        await page.getByRole('button', { name: /^(New submittal|تقديم جديد)$/ }).click();
        const dialog = page.getByRole('dialog');
        const asked = page.waitForRequest((request) => request.url().includes('nodeType=activity'));
        await dialog.getByRole('combobox').first().selectOption('method_statement');
        await asked;
        await expectSound(page);
        await picture(page, `submittal-method-${language}-${size.name}`);

        await dialog
          .getByRole('textbox', { name: METHOD[language].title })
          .fill('Lift shaft works');
        const sent = page.waitForRequest((request) => request.method() === 'POST');
        await dialog.getByRole('button', { name: METHOD[language].save }).click();
        expect((await sent).postDataJSON()).toMatchObject({
          kind: 'method_statement',
          titleEn: 'Lift shaft works',
        });
      });
    });
  }
}

/** One submittal with the consultant under a review date, and one sent back with a date. */
function dated(language: 'en' | 'ar'): readonly SubmittalDetail[] {
  const byRef = (ref: string) => {
    const found = submittals(language).find((record) => record.ref === ref);
    if (!found) throw new Error(`The data holds ${ref}.`);
    return found;
  };
  const waiting = byRef('MT-SHD-AR-021');
  const reviewDueOn = '2026-12-28';
  const resubmissionDueOn = '2027-01-04';
  const sheet: SubmittalDetail = {
    ...waiting,
    reviewDueOn,
    // One date: the step is due at the end of the day the record names.
    reviewSteps: waiting.reviewSteps.map((step) =>
      step.status === 'open' ? { ...step, dueAt: `${reviewDueOn}T19:59:59.000Z` } : step,
    ),
    revisions: waiting.revisions.map((revision) => ({ ...revision, reviewDueOn })),
  };
  const tile = byRef('MT-MAS-AR-014');
  const back = { state: 'returned', outcome: 'revise_and_resubmit', outcomeCode: 'C' } as const;
  const returned: SubmittalDetail = {
    ...tile,
    ...back,
    resubmissionDueOn,
    // What was sent has a file, as everything sent does.
    revisionId: waiting.revisionId,
    files: waiting.files,
    reviewSteps: tile.reviewSteps.map((step) => ({
      ...step,
      status: 'decided',
      outcome: step.outcome ?? back.outcome,
      outcomeCode: step.outcomeCode ?? back.outcomeCode,
      decidedAt: step.decidedAt ?? '2026-12-22T06:00:00.000Z',
      choices: [],
    })),
    revisions: tile.revisions.map((revision) =>
      revision.id === tile.revisionId
        ? { ...revision, ...back, id: waiting.revisionId, resubmissionDueOn }
        : revision,
    ),
  };
  return [sheet, returned];
}

const DATES = {
  en: { card: 'Dates', due: '28 Dec 2026', again: '4 Jan 2027' },
  ar: { card: 'التواريخ', due: '28 ديسمبر 2026', again: '4 يناير 2027' },
} as const;

for (const language of ['en', 'ar'] as const) {
  test.describe(`${language}, the two dates of a submittal`, () => {
    test.use({ viewport: { width: 1440, height: 900 }, locale: language, deviceScaleFactor: 2 });

    test('stand on the register and on the record', async ({ page }) => {
      const records = dated(language);
      const words = DATES[language];
      await serveSubmittals(page, language, records);
      await page.route(
        (url) => url.pathname.endsWith('/signatures'),
        (route) => route.fulfill({ json: { data: [] } }),
      );
      await page.goto(`${register}?view=all`);
      const table = page.getByRole('table');
      await expect(table).toContainText(words.due);
      await expect(table).toContainText(words.again);
      await expectSound(page);
      await picture(page, `dates-register-${language}`);

      for (const [index, date] of [words.due, words.again].entries()) {
        await page.goto(`${register}/${records[index]?.id ?? ''}`);
        await expect(page.getByRole('region', { name: words.card })).toContainText(date);
        await sheetDrawn(page, 'desktop');
        await expectSound(page);
        await picture(page, `dates-record-${index === 0 ? 'review' : 'again'}-${language}`);
      }
    });
  });
}

/** What a run over a draft whose sheet lacks its revision answers. */
// In the order the server sends them, by name of the check: the warning comes first.
const FOUND: PrecheckReport = {
  ranAt: '2026-12-23T06:00:00.000Z',
  data: [
    {
      checkKey: 'file_name_convention',
      result: 'fail',
      severity: 'warn',
      attachmentId: '6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
      filename: 'MT-SHD-AR-021 rev B.pdf',
      sheetRef: null,
      detailCode: 'FILE_NAME_PATTERN_MISMATCH',
      found: 'MT-SHD-AR-021 rev B.pdf',
      expected: 'MT-ABC-{DISC}-SHD-{SEQ:3}',
    },
    {
      checkKey: 'title_block_present',
      result: 'fail',
      severity: 'block',
      attachmentId: '6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
      filename: 'MT-SHD-AR-021 rev B.pdf',
      sheetRef: '1',
      detailCode: 'TITLE_BLOCK_FIELD_MISSING',
      found: null,
      expected: 'revision',
    },
  ],
};

const CHECKS = {
  en: {
    card: 'Checks before sending',
    run: 'Check files',
    stops: /Stops sending/,
    field: 'revision',
  },
  ar: {
    card: 'فحوص ما قبل الإرسال',
    run: 'افحص الملفات',
    stops: /يمنع الإرسال/,
    field: 'المراجعة',
  },
} as const;

for (const language of ['en', 'ar'] as const) {
  for (const size of [widths[0], widths[2]]) {
    test.describe(`${language}, ${size.name}, the checks of a draft`, () => {
      test.use({
        viewport: { width: size.width, height: size.height },
        locale: language,
        deviceScaleFactor: 2,
      });

      test('are run from the draft and say what stops it and what only warns', async ({ page }) => {
        const words = CHECKS[language];
        const draft = submittals(language)[2];
        await serveSubmittals(page, language);
        await servePrecheck(page, FOUND);
        await page.goto(`${register}/${draft?.id ?? ''}`);
        const card = page.getByRole('region', { name: words.card });

        await card.getByRole('button', { name: words.run }).click();

        await expect(card.getByRole('listitem')).toHaveCount(2);
        // What stops sending is read first.
        await expect(card.getByRole('listitem').first()).toContainText(words.stops);
        await expect(card.getByRole('listitem').first()).toContainText(words.field);
        await expectSound(page);
        await card.scrollIntoViewIfNeeded();
        await picture(page, `submittal-checks-${language}-${size.name}`);
      });
    });
  }
}

test('the register is narrowed to a location, and keeps it from view to view', async ({ page }) => {
  await serveSubmittals(page, 'en');
  await page.goto(`${register}?view=all`);

  const asked = page.waitForRequest((request) =>
    decodeURIComponent(request.url()).includes(`filter[locationNodeId]=${TOWER_LOCATION_ID}`),
  );
  await page.getByLabel('Location').selectOption(TOWER_LOCATION_ID);
  await asked;
  await expect(page).toHaveURL(new RegExp(`location=${TOWER_LOCATION_ID}`));
  await page.getByRole('link', { name: 'Late', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`view=late.*location=|location=.*view=late`));
});
