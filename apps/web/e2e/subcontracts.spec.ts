import { expect, test, type Page } from '@playwright/test';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// From the register to a back-charge and through its notice, over a fake API with synthetic
// records. With SCREENSHOT_DIR set, the run also writes the pictures.

const BASE = `/api/v1/projects/${PROJECT.projectId}`;
const SHOTS = process.env['SCREENSHOT_DIR'];
const id = (tail: string) => `0190c7a1-0000-7000-8000-000000000${tail}`;

function records(language: 'en' | 'ar') {
  const say = (en: string, ar: string) => (language === 'en' ? en : ar);
  const header = {
    contractId: id('0c2'),
    reference: 'SC-2026-04',
    title: say('Facade and glazing subcontract', 'عقد الواجهات والزجاج من الباطن'),
    subcontractorParticipantId: id('0a1'),
  };
  const charge = {
    id: id('0b1'),
    ref: 'BC-TWR-0001',
    status: 'raised',
    cause: say('Broken kerbs at the loading bay', 'تلف حواف الرصيف عند منطقة التحميل'),
    amountMinor: 1_250_050,
    agreedAmountMinor: null,
    currency: 'AED',
    responseDueOn: null,
  };
  const detail = {
    ...charge,
    contractId: header.contractId,
    evidence: say('Site report 7 and photographs', 'تقرير الموقع رقم 7 وصور'),
    costedBasis: say('12 m at the subcontract rate', '12 مترًا بسعر عقد الباطن'),
    raisedAt: '2026-12-20T08:00:00.000Z',
    notifiedOn: null,
    answeredOn: null,
    answerNote: null,
    withdrawnReason: null,
    rowVersion: 3,
    canChange: true,
    canNotify: true,
    canAnswer: false,
    canWithdraw: true,
  };
  const terms = {
    id: id('0d1'),
    pricing: 'lump_sum',
    scope: say('Curtain wall, windows and doors', 'الجدران الستارية والنوافذ والأبواب'),
    payWhenPaid: true,
    longStopDays: 90,
    backChargeResponseDays: 14,
    recordedAt: '2026-11-02T08:00:00.000Z',
  };
  return { header, charge, detail, terms };
}

/** What the screens sent, in order. */
async function serve(page: Page, language: 'en' | 'ar') {
  const { header, charge, detail, terms } = records(language);
  const sent: { path: string; ifMatch: string | undefined; body: unknown }[] = [];
  await fakeServer(page, {
    signedIn: true,
    permissions: ['subcontract:view'],
    displayName: 'Mariam Haddad',
  });
  await page.route(
    (url) => url.pathname.startsWith(BASE),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(BASE.length);
      if (request.method() === 'POST') {
        sent.push({ path, ifMatch: request.headers()['if-match'], body: request.postDataJSON() });
        if (path.endsWith('/back-charges')) {
          return route.fulfill({ status: 201, json: { id: charge.id, ref: charge.ref } });
        }
        return route.fulfill({ json: detail });
      }
      if (path === '/subcontracts') {
        const item = { ...header, hasTerms: true, openBackCharges: 1 };
        return route.fulfill({ json: { items: [item], truncated: false } });
      }
      if (path === `/subcontracts/${header.contractId}`) {
        return route.fulfill({
          json: {
            ...header,
            terms: [terms],
            backCharges: [charge],
            backChargesTruncated: false,
            canSetTerms: true,
            canRaise: true,
          },
        });
      }
      if (path === `/back-charges/${charge.id}`) return route.fulfill({ json: detail });
      return route.fallback();
    },
  );
  return sent;
}

async function check(page: Page, name: string) {
  expect(await outsideTheViewport(page)).toEqual([]);
  expect(await seriousViolations(page)).toEqual([]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

const register = `/projects/${PROJECT.projectId}/subcontracts`;

for (const language of ['en', 'ar'] as const) {
  const words = {
    en: {
      raise: 'Raise a back-charge',
      save: 'Save',
      required: 'This is required.',
      cause: 'Cause',
      evidence: 'Evidence',
      basis: 'How the cost was worked out',
      amount: 'Amount (AED)',
      notify: 'Record the notice',
      notifiedOn: 'Notice given on',
    },
    ar: {
      raise: 'تسجيل خصم',
      save: 'حفظ',
      required: 'هذا الحقل مطلوب.',
      cause: 'السبب',
      evidence: 'الإثبات',
      basis: 'أساس احتساب التكلفة',
      amount: 'المبلغ (AED)',
      notify: 'تسجيل الإخطار',
      notifiedOn: 'تاريخ الإخطار',
    },
  }[language];

  for (const [size, viewport] of [
    ['wide', { width: 1440, height: 900 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    test(`a back-charge from the register, ${language}, ${size}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const sent = await serve(page, language);
      await page.goto(register);
      if (language === 'ar') await switchToArabic(page);
      await check(page, `subcontracts-${language}-${size}`);

      await page.getByRole('link', { name: 'SC-2026-04' }).click();
      await expect(page.getByRole('link', { name: 'BC-TWR-0001' })).toBeVisible();
      await expect(page.getByText('12,500.50')).toBeVisible();
      await check(page, `subcontract-${language}-${size}`);

      await page.getByRole('button', { name: words.raise }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: words.save }).click();
      await expect(dialog.getByText(words.required).first()).toBeVisible();
      expect(sent).toEqual([]);
      await dialog.getByLabel(words.cause).fill('Damaged door frame');
      await dialog.getByLabel(words.evidence).fill('Photographs');
      await dialog.getByLabel(words.basis).fill('One frame');
      await dialog.getByLabel(words.amount).fill('1,250.50');
      await check(page, `raise-${language}-${size}`);
      await dialog.getByRole('button', { name: words.save }).click();

      // The new charge opens; its notice goes out at the version shown.
      await page.getByRole('button', { name: words.notify }).click();
      await page.getByRole('dialog').getByLabel(words.notifiedOn).fill('2026-12-21');
      await page.getByRole('dialog').getByRole('button', { name: words.save }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(sent).toEqual([
        {
          path: `/subcontracts/${id('0c2')}/back-charges`,
          ifMatch: undefined,
          body: {
            cause: 'Damaged door frame',
            evidence: 'Photographs',
            costedBasis: 'One frame',
            amountMinor: 125_050,
            currency: 'AED',
          },
        },
        {
          path: `/back-charges/${id('0b1')}/notify`,
          ifMatch: '"3"',
          body: { notifiedOn: '2026-12-21' },
        },
      ]);
      await check(page, `back-charge-${language}-${size}`);
      await context.close();
    });
  }
}
