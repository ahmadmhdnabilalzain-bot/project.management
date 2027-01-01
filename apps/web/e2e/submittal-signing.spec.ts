import type { SignatureChallengeResponse, SubmittalSignature } from '@pm/contracts';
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

// Deciding a review with a signature, and the signatures afterwards, over a fake API with synthetic
// records. With SCREENSHOT_DIR set, the same run also writes the pictures of the pull request.

const shots = process.env['SCREENSHOT_DIR'];
const REGISTER = `/projects/${PROJECT.projectId}/document-control/submittals`;

/** The toilet block layout, waiting for the consultant; its step asks for a signature. */
function record(language: 'en' | 'ar') {
  const sheet = submittals(language).find((entry) => entry.ref === 'MT-SHD-AR-021');
  if (!sheet) throw new Error('The data holds the toilet block layout.');
  return {
    ...sheet,
    reviewSteps: sheet.reviewSteps.map((step) => ({
      ...step,
      signatureRequired: step.status === 'open',
    })),
  };
}

const challenge = (language: 'en' | 'ar'): SignatureChallengeResponse => ({
  challengeId: '0190c7a1-0000-7000-8000-00000000c001',
  ref: 'MT-SHD-AR-021',
  revisionNo: 1,
  title: { en: 'Accessible toilet layout', ar: 'مخطط دورة المياه لذوي الإعاقة' },
  subjectSha256: 'a'.repeat(64),
  intent: {
    code: 'return_record',
    version: 1,
    textEn:
      'I confirm that I reviewed this record in the version identified above and return it on behalf of my organisation: the documents are to be revised and submitted again.',
    textAr:
      'أُقِرّ بأنني راجعت هذا السجل بالنسخة المحددة أعلاه وأعيده نيابةً عن جهتي، لتُنقَّح المستندات ويُعاد تقديمها.',
  },
  outcome: 'revise_and_resubmit',
  comment:
    language === 'ar'
      ? 'حرّك باب دورة المياه لذوي الإعاقة بحيث يفتح إلى الخارج.'
      : 'Move the accessible cubicle door so that it opens outwards.',
  resubmissionDueOn: '2026-12-21',
  files: [
    {
      documentVersionId: '0190c7a1-0000-7000-8000-00000000a010',
      role: 'primary',
      sha256: 'b'.repeat(64),
      fileName: 'MT-AR-L05-202-toilet-block.pdf',
    },
  ],
  signer: { nameEn: 'Mariam Haddad', nameAr: null, roleKey: 'resident_engineer' },
  expiresAt: '2026-12-23T06:05:00.000Z',
});

const signature = (step: string): SubmittalSignature => ({
  signatureId: '0190c7a1-0000-7000-8000-000000000051',
  stepId: step,
  revisionNo: 1,
  outcome: 'revise_and_resubmit',
  signerName: 'Mariam Haddad',
  roleKey: 'resident_engineer',
  organisationId: '0190c7a1-0000-7000-8000-00000000000a',
  organisationName: 'Gulf Design',
  signedAt: '2026-12-23T06:01:00.000Z',
  verdict: 'valid',
});

const SHEET_URL = '/e2e-sheet.pdf';
let drawing: Buffer;

test.beforeAll(async ({ browser }) => {
  drawing = await sheetPdf(browser, ISSUED);
});

/** Serves the record, the request to sign and the decision; afterwards the record is returned. */
async function serve(page: Page, language: 'en' | 'ar', refusal?: string) {
  const waiting = record(language);
  const open = waiting.reviewSteps.find((step) => step.status === 'open');
  if (!open) throw new Error('One step is open.');
  let isSigned = false;
  await page.clock.setFixedTime('2026-12-23T06:00:00.000Z');
  await fakeServer(page, {
    signedIn: true,
    permissions: ['submittal:view'],
    displayName: 'Mariam Haddad',
  });
  const under = (path: string) => (url: URL) =>
    url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/${path}`);
  await page.route(
    (url) => url.pathname === SHEET_URL,
    (route) => route.fulfill({ body: drawing, contentType: 'application/pdf' }),
  );
  await page.route(under('attachments'), (route) => {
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
  });
  await page.route(under('submittals'), (route) => {
    if (route.request().url().endsWith('/signatures')) {
      return route.fulfill({ json: { data: isSigned ? [signature(open.stepId)] : [] } });
    }
    const returned = {
      ...waiting,
      state: 'returned',
      outcome: 'revise_and_resubmit',
      outcomeCode: 'C',
      reviewSteps: waiting.reviewSteps.map((step) =>
        step.stepId === open.stepId
          ? {
              ...step,
              status: 'decided',
              outcome: 'revise_and_resubmit',
              outcomeCode: 'C',
              comment: challenge(language).comment,
              decidedAt: '2026-12-23T06:01:00.000Z',
              choices: [],
            }
          : step,
      ),
    };
    return route.fulfill({ json: isSigned ? returned : waiting });
  });
  await servePrecheck(page);
  await page.route(under('signatures/challenges'), (route) =>
    route.fulfill({ status: 201, json: challenge(language) }),
  );
  await page.route(under('workflow/steps'), (route) => {
    if (refusal) {
      return route.fulfill({
        status: 422,
        contentType: 'application/problem+json',
        json: {
          type: 'about:blank',
          title: 'Refused',
          status: 422,
          code: refusal,
          requestId: 'e2e-refusal',
          instance: '/api/v1',
        },
      });
    }
    isSigned = true;
    return route.fulfill({
      json: {
        id: open.stepId,
        key: open.stepKey,
        status: 'decided',
        outcome: 'revise_and_resubmit',
        decidedAt: '2026-12-23T06:01:00.000Z',
        rowVersion: 3,
      },
    });
  });
  await page.goto(`${REGISTER}/${waiting.id}`);
}

async function expectSound(page: Page) {
  expect(await seriousViolations(page)).toEqual([]);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  expect(await outsideTheViewport(page)).toEqual([]);
}

async function picture(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
}

async function openSigning(page: Page) {
  await page.getByRole('radio', { name: /^C · / }).check();
  await page.getByRole('textbox').fill('Move the accessible cubicle door.');
  await page.getByRole('button', { name: /^(Review and sign|المراجعة والتوقيع)$/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

async function draw(page: Page) {
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: /^(Draw it|ارسموا توقيعكم)$/ }).check();
  const pad = dialog.getByRole('img');
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  if (!box) throw new Error('The pad must be on screen.');
  const at = (x: number, y: number) => [box.x + box.width * x, box.y + box.height * y] as const;
  await page.mouse.move(...at(0.15, 0.6));
  await page.mouse.down();
  for (const [x, y] of [
    [0.25, 0.2],
    [0.32, 0.75],
    [0.45, 0.35],
    [0.55, 0.65],
    [0.7, 0.4],
    [0.85, 0.55],
  ] as const) {
    await page.mouse.move(...at(x, y), { steps: 4 });
  }
  await page.mouse.up();
  return pad;
}

const widths = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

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

        test('signing: what is signed, the mark, and the signature afterwards', async ({
          page,
        }) => {
          await serve(page, language);
          const dialog = await openSigning(page);
          await expect(dialog).toContainText('MT-AR-L05-202-toilet-block.pdf');
          await expectSound(page);
          await picture(page, `signing-${language}-${scheme}-${size.name}`);

          await draw(page);
          await expectSound(page);
          await picture(page, `signing-drawn-${language}-${scheme}-${size.name}`);
          const sent = page.waitForRequest((request) => request.url().endsWith('/decisions'));
          await dialog.getByRole('button', { name: /^(Sign and record|وقّعوا وسجّلوا)$/ }).click();
          const body = (await sent).postDataJSON() as { signature: { mark: { kind: string } } };
          expect(body.signature.mark.kind).toBe('drawn');

          const card = page.getByRole('region', { name: /^(Signatures|التوقيعات)$/ });
          await expect(card).toContainText('Mariam Haddad');
          await card.scrollIntoViewIfNeeded();
          if (size.name === 'desktop') {
            await expect(page.getByRole('img', { name: /MT-SHD-AR-021/ })).toBeVisible();
            await page.evaluate(() => {
              window.scrollTo(0, 0);
            });
          }
          await expectSound(page);
          await picture(page, `signed-${language}-${scheme}-${size.name}`);
        });
      });
    }
  }
}

test('a refusal is said inside the dialog and nothing is lost', async ({ page }) => {
  await serve(page, 'en', 'SIGNATURE_CHALLENGE_EXPIRED');
  const dialog = await openSigning(page);
  await dialog.getByRole('textbox', { name: 'Your name' }).fill('M. Haddad');
  await dialog.getByRole('button', { name: 'Sign and record' }).click();
  await expect(dialog.getByRole('alert')).toContainText('This took too long');
  await expect(dialog.getByRole('button', { name: 'Show it again' })).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Your name' })).toHaveValue('M. Haddad');
  await expectSound(page);
  await picture(page, 'signing-refused-en-light-desktop');
});

test('the dialog is worked with the keyboard alone and gives the focus back', async ({ page }) => {
  await serve(page, 'en');
  const dialog = await openSigning(page);
  await page.getByRole('textbox', { name: 'Your name' }).focus();
  await page.keyboard.type('M. Haddad');
  await page.keyboard.press('Escape');
  // What was typed is asked about first; the answer that loses nothing has the focus.
  await expect(dialog.getByRole('button', { name: 'Keep editing' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Review and sign' })).toBeFocused();
});
