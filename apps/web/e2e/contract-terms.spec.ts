import { expect, test, type Page } from '@playwright/test';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// A notice from the register to its record, then the terms of its contract, over a fake API with
// synthetic records, as the contractor and as the consultant. With SCREENSHOT_DIR set, the run
// also writes the pictures.

const API = `/api/v1/projects/${PROJECT.projectId}`;
const SHOTS = process.env['SCREENSHOT_DIR'];
const id = (tail: string) => `0190c7a1-0000-7000-8000-000000000${tail}`;
const CONTRACT = id('0c1');

function records(language: 'en' | 'ar', isMoneySide: boolean) {
  const say = (en: string, ar: string) => (language === 'en' ? en : ar);
  const client = { participantId: id('a01'), name: 'Cedar Developments', nameAr: 'سيدار للتطوير' };
  const builder = { participantId: id('a02'), name: 'Ironbark', nameAr: 'أيرنبارك' };
  const notice = {
    id: id('001'),
    contractId: CONTRACT,
    contractReference: 'MC-2026-01',
    number: 3,
    kind: 'delay',
    subject: say('Late access to the podium', 'تأخر تسليم منطقة المنصة'),
    clause: '8.5',
    servedBy: builder,
    servedTo: [client],
    servedOn: '2026-11-02',
    replyDueOn: '2026-11-16',
    status: 'open',
    closedOn: null,
    overdue: true,
    rowVersion: 1,
  };
  const contract = {
    id: CONTRACT,
    reference: 'MC-2026-01',
    title: null,
    kind: 'main',
    parentContractId: null,
    contractForm: null,
    pricingBasis: null,
    isPrimary: true,
    projectId: PROJECT.projectId,
    createdByParticipantId: client.participantId,
    rowVersion: 1,
  };
  const terms = {
    items: [
      {
        id: id('071'),
        key: 'notice_reply_period_days',
        days: 14,
        text: null,
        effectiveFrom: '2026-01-01',
        clause: '1.3',
        inForce: true,
      },
    ],
    canAdd: isMoneySide,
    showsMoney: isMoneySide,
  };
  const money = {
    items: [
      {
        id: id('072'),
        key: 'delay_damages_per_day',
        basisPoints: null,
        amountMinor: 2_500_000,
        currency: 'AED',
        effectiveFrom: '2026-01-01',
        clause: '8.8',
        inForce: true,
      },
    ],
  };
  const mobilisation = {
    items: [
      {
        id: id('081'),
        kind: 'hoarding',
        title: say('Boundary hoarding along the east road', 'السياج المؤقت على الطريق الشرقي'),
        dueOn: '2026-12-01',
        doneOn: null,
        withdrawn: false,
        late: true,
        doneLate: false,
        firstDueOn: '2026-12-01',
        rowVersion: 1,
      },
    ],
    canAdd: isMoneySide,
    canEdit: isMoneySide,
  };
  return { client, builder, notice, contract, terms, money, mobilisation };
}

async function serve(page: Page, language: 'en' | 'ar', isMoneySide: boolean) {
  const data = records(language, isMoneySide);
  const amountsAsked: string[] = [];
  await fakeServer(page, {
    signedIn: true,
    permissions: [
      'contract:view',
      'contract_notice:view',
      'contract_event:view',
      // The consultant's roles carry no checklist.
      ...(isMoneySide ? ['mobilisation:view'] : []),
    ],
    displayName: 'Mariam Haddad',
  });
  await page.route(
    (url) =>
      url.pathname.startsWith(`${API}/contract-notices`) ||
      url.pathname.startsWith(`${API}/contracts/`),
    async (route) => {
      const path = new URL(route.request().url()).pathname.slice(API.length);
      if (path === '/contract-notices') {
        const contractChoices = isMoneySide
          ? [
              {
                id: CONTRACT,
                reference: data.contract.reference,
                title: null,
                parties: [data.client],
              },
            ]
          : [];
        return route.fulfill({
          json: { items: [data.notice], truncated: false, contractChoices },
        });
      }
      if (path.startsWith('/contract-notices/')) {
        const detail = { ...data.notice, canMarkReplied: false, canWithdraw: isMoneySide };
        return route.fulfill({ json: detail });
      }
      if (path.endsWith('/money-terms')) {
        amountsAsked.push(path);
        return route.fulfill({ json: data.money });
      }
      if (path.endsWith('/terms')) return route.fulfill({ json: data.terms });
      if (path.endsWith('/mobilisation')) return route.fulfill({ json: data.mobilisation });
      if (path.endsWith('/events')) {
        return route.fulfill({ json: { items: [], canAdd: false } });
      }
      return route.fulfill({ json: data.contract });
    },
  );
  return amountsAsked;
}

async function check(page: Page, name: string) {
  expect(await outsideTheViewport(page)).toEqual([]);
  expect(await seriousViolations(page)).toEqual([]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

for (const language of ['en', 'ar'] as const) {
  const words = {
    en: { create: 'Record a notice', money: 'Rates and amounts', periods: 'Periods and wordings' },
    ar: { create: 'سجّل إشعارًا', money: 'النسب والمبالغ', periods: 'المدد والنصوص' },
  }[language];

  for (const [size, viewport] of [
    ['wide', { width: 1440, height: 900 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    for (const [party, isMoneySide] of [
      ['contractor', true],
      ['consultant', false],
    ] as const) {
      test(`notices and terms as the ${party}, ${language}, ${size}`, async ({ browser }) => {
        const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
        const page = await context.newPage();
        const amountsAsked = await serve(page, language, isMoneySide);
        await page.goto(`/projects/${PROJECT.projectId}/notices`);
        if (language === 'ar') await switchToArabic(page);
        const { subject } = records(language, isMoneySide).notice;
        const link = page.getByRole('link', { name: subject });
        await expect(link).toBeVisible();
        await expect(page.getByRole('button', { name: words.create })).toHaveCount(
          isMoneySide ? 1 : 0,
        );
        await check(page, `notices-${party}-${language}-${size}`);

        await link.click();
        await expect(page.getByText(subject).last()).toBeVisible();
        await check(page, `notice-${party}-${language}-${size}`);

        await page.goto(`/projects/${PROJECT.projectId}/contracts/${CONTRACT}/terms`);
        await expect(page.getByRole('region', { name: words.periods })).toBeVisible();
        if (isMoneySide) {
          await expect(page.getByRole('region', { name: words.money })).toContainText('25,000.00');
        } else {
          await expect(page.getByRole('region', { name: words.money })).toHaveCount(0);
        }
        const checklist = page.getByText(
          records(language, isMoneySide).mobilisation.items[0]?.title ?? '',
        );
        await expect(checklist).toHaveCount(isMoneySide ? 1 : 0);
        expect(amountsAsked.length > 0).toBe(isMoneySide);
        await check(page, `terms-${party}-${language}-${size}`);
        await context.close();
      });
    }
  }
}
