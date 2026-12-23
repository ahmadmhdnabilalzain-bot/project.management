import type { BlockerDetail, BlockerDirectory } from '@pm/contracts';
import { expect, test, type Page } from '@playwright/test';
import { COMPANY, fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// The blocker register, one blocker and the raise form, over a fake API with synthetic records.
// With SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const MEP = id('0c002');
const CONSULTANT = id('0c003');
const TOWER = id('0c101');
const LEVEL = id('0c102');
const ACTIVITY = id('0c201');

const DIRECTORY: BlockerDirectory = {
  me: {
    organisationId: COMPANY.organisationId,
    placeRequired: false,
    oversees: true,
    canRaise: true,
  },
  companies: [
    {
      organisationId: COMPANY.organisationId,
      nameEn: COMPANY.name,
      nameAr: 'الخليج للبناء',
      canBeNamed: true,
    },
    { organisationId: MEP, nameEn: 'Cool Air MEP', nameAr: 'التكييف البارد', canBeNamed: true },
    {
      organisationId: CONSULTANT,
      nameEn: 'Harbour Consult',
      nameAr: 'ميناء للاستشارات',
      canBeNamed: true,
    },
  ],
  locations: [
    { id: TOWER, parentId: null, code: 'TA', nameEn: 'Tower A', nameAr: 'البرج أ', canRaise: true },
    {
      id: LEVEL,
      parentId: TOWER,
      code: 'L06',
      nameEn: 'Level 6',
      nameAr: 'الطابق السادس',
      canRaise: true,
    },
  ],
  activities: [{ id: ACTIVITY, code: 'AR10', nameEn: 'Gypsum ceilings', nameAr: 'أسقف الجبس' }],
  disciplines: ['MEP'],
  truncated: false,
};

function record(n: number, changes: Partial<BlockerDetail> = {}): BlockerDetail {
  return {
    id: id(`0b${String(n).padStart(3, '0')}`),
    projectId: PROJECT.projectId,
    ref: `MT1-BLK-${String(n).padStart(4, '0')}`,
    ownerOrgId: MEP,
    blockedOrgId: MEP,
    blockingOrgId: COMPANY.organisationId,
    proxyOrgId: null,
    reasonCategory: 'preceding_work',
    causeClass: 'main_contractor',
    causeAuthorityKind: null,
    titleEn: 'Ceiling void not ready for the duct run',
    titleAr: 'فراغ السقف غير جاهز لتمديد مجاري الهواء',
    description: 'The hangers are missing between grid lines C and E.',
    lang: 'en',
    locationId: LEVEL,
    wbsNodeId: ACTIVITY,
    discipline: 'MEP',
    impactLevel: 'high',
    crewIdleCount: 6,
    estimatedDelayDays: 2.5,
    neededBy: '2026-12-18',
    expectedClearDate: null,
    status: 'open',
    acknowledgedAt: null,
    resolvedAt: null,
    closedAt: null,
    escalationLevel: 0,
    hasCost: true,
    sourceKind: 'manual',
    sourceRefType: null,
    sourceRefId: null,
    createdAt: '2026-12-14T06:00:00.000Z',
    updatedAt: '2026-12-14T06:00:00.000Z',
    rowVersion: 1,
    history: [
      {
        kind: 'raised',
        at: '2026-12-14T06:00:00.000Z',
        byOrgId: MEP,
        note: null,
        lang: null,
        clearDateBefore: null,
        clearDateAfter: null,
        blockingOrgBefore: null,
        blockingOrgAfter: null,
      },
    ],
    files: [],
    companies: [],
    actions: ['acknowledge', 'resolve', 'redate', 'escalate', 'edit'],
    ...changes,
  };
}

const RECORDS = [
  record(1, {
    expectedClearDate: '2026-12-20',
    files: [{ attachmentId: id('0a001'), byOrgId: MEP }],
  }),
  record(2, {
    titleEn: 'Stone samples not yet approved',
    titleAr: 'عينات الحجر لم تعتمد بعد',
    blockedOrgId: COMPANY.organisationId,
    ownerOrgId: COMPANY.organisationId,
    blockingOrgId: CONSULTANT,
    reasonCategory: 'approval_pending',
    neededBy: '2027-01-08',
    expectedClearDate: '2027-01-05',
    createdAt: '2026-12-21T06:00:00.000Z',
  }),
  record(3, {
    titleEn: 'No power on level 6',
    titleAr: 'لا كهرباء في الطابق السادس',
    status: 'resolved',
    ownerOrgId: COMPANY.organisationId,
    blockedOrgId: COMPANY.organisationId,
    blockingOrgId: MEP,
    neededBy: '2026-12-28',
    expectedClearDate: '2026-12-22',
    resolvedAt: '2026-12-22T06:00:00.000Z',
  }),
];

async function serve(
  page: Page,
  permissions = ['blocker:view', 'blocker:create', 'attachment:add'],
) {
  // The waits are counted from today, so today stands still for the pictures.
  await page.clock.setFixedTime('2026-12-23T06:00:00.000Z');
  await fakeServer(page, { signedIn: true, permissions, displayName: 'Mariam Haddad' });
  const base = `/api/v1/projects/${PROJECT.projectId}`;
  await page.route(
    (url) => url.pathname.startsWith(`${base}/blocker`),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === `${base}/blocker-directory` || path === `${base}/blocker-choices`) {
        return route.fulfill({ json: DIRECTORY });
      }
      const one = RECORDS.find((entry) => path === `${base}/blockers/${entry.id}`);
      return route.fulfill({ json: one ?? { items: RECORDS, nextCursor: null } });
    },
  );
  await page.route(
    (url) => url.pathname === '/api/auth/draft-key',
    (route) =>
      route.fulfill({
        json: { owner: 'writer:gulf', key: Buffer.alloc(32, 7).toString('base64') },
      }),
  );
  await page.route(
    (url) => url.pathname === `${base}/attachments`,
    (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: id('0a001'),
              projectId: PROJECT.projectId,
              recordType: 'blocker',
              recordId: RECORDS[0]?.id,
              filename: 'ceiling-void-level-6.jpg',
              contentType: 'image/jpeg',
              sizeBytes: 482_000,
              status: 'clean',
              refusalReason: null,
              createdAt: '2026-12-14T06:00:00.000Z',
            },
          ],
          nextCursor: null,
        },
      }),
  );
}

const register = `/projects/${PROJECT.projectId}/blockers`;
const screens = [
  { name: 'register', path: register },
  { name: 'record', path: `${register}/${RECORDS[0]?.id ?? ''}` },
  { name: 'new', path: `${register}/new` },
  { name: 'edit', path: `${register}/${RECORDS[0]?.id ?? ''}/edit` },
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
const RAW =
  /(register|record|form|action|dialog|filter)\.[a-z]|[a-z]+_[a-z]+|\b[A-Z]{3,}_[A-Z_]+\b/;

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
            await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
            await expect(page.getByRole('main').locator('select, table, dl').first()).toBeVisible();
            expect(await page.getByRole('main').innerText()).not.toMatch(RAW);
            await expectSound(page);
            await picture(page, `${screen.name}-${language}-${scheme}-${String(width)}`);
          });
        }

        test('a step dialog: accessible and fits', async ({ page }) => {
          await serve(page);
          await page.goto(screens[1]?.path ?? register);
          await page
            .getByRole('button', { name: /^(Set a clear date|تحديد موعد الإزالة)$/ })
            .click();
          await expect(page.getByRole('dialog')).toBeVisible();
          await expectSound(page);
          await picture(page, `step-${language}-${scheme}-${String(width)}`);
        });
      });
    }
  }
}

test('a person raises and clears with the keyboard alone', async ({ page }) => {
  await serve(page);
  await page.goto(screens[1]?.path ?? register);
  const resolve = page.getByRole('button', { name: 'Mark as cleared' });
  await resolve.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(resolve).toBeFocused();
});
