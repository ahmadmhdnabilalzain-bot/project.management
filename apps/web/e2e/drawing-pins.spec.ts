import type { BlockerResponse, CreatePin, Pin, PlacePin } from '@pm/contracts';
import { expect, test, type Page, type Route } from '@playwright/test';
import { DETAIL, ISSUED, id, sheetPdf } from './drawing-data';
import {
  COMPANY,
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// The story of a pin, over a fake API with synthetic data: a blocker is put on the sheet, found
// there again and opened. With SCREENSHOT_DIR set, the run also writes the pictures.

const SHEET_URL = '/e2e-sheet.pdf';
const DRAWING = `/projects/${PROJECT.projectId}/document-control/drawings/${DETAIL.id}`;
const shots = process.env['SCREENSHOT_DIR'];
let sheet: Buffer;

test.beforeAll(async ({ browser }) => {
  sheet = await sheetPdf(browser, ISSUED);
});

const BLOCKER: BlockerResponse = {
  id: id('0b001'),
  projectId: PROJECT.projectId,
  ref: 'MT1-BLK-0001',
  ownerOrgId: COMPANY.organisationId,
  blockedOrgId: COMPANY.organisationId,
  blockingOrgId: COMPANY.organisationId,
  proxyOrgId: null,
  reasonCategory: 'preceding_work',
  causeClass: 'main_contractor',
  causeAuthorityKind: null,
  titleEn: 'Ceiling void not ready',
  titleAr: 'فراغ السقف غير جاهز',
  description: 'Ducts are not fixed.',
  lang: 'en',
  locationId: null,
  wbsNodeId: null,
  discipline: 'MEP',
  impactLevel: 'high',
  crewIdleCount: 6,
  estimatedDelayDays: 2.5,
  neededBy: '2027-01-05',
  expectedClearDate: null,
  status: 'open',
  acknowledgedAt: null,
  resolvedAt: null,
  closedAt: null,
  escalationLevel: 0,
  hasCost: false,
  sourceKind: 'manual',
  sourceRefType: null,
  sourceRefId: null,
  createdAt: '2027-01-01T06:00:00.000Z',
  updatedAt: '2027-01-01T06:00:00.000Z',
  rowVersion: 1,
};

const made = (place: CreatePin | PlacePin, rowVersion: number): Pin => ({
  id: id('0e001'),
  drawingId: DETAIL.id,
  revisionId: place.revisionId,
  page: place.page,
  x: place.x,
  y: place.y,
  status: 'placed',
  record: {
    type: 'blocker',
    id: BLOCKER.id,
    reference: BLOCKER.ref,
    titleEn: BLOCKER.titleEn,
    titleAr: BLOCKER.titleAr,
    closed: false,
  },
  mayChange: true,
  rowVersion,
});

const listed = <T>(data: readonly T[]) => ({ data, page: { limit: 200, nextCursor: null } });

async function serve(page: Page) {
  const saved: Pin[] = [];
  await fakeServer(page, {
    signedIn: true,
    permissions: [
      'drawing:view',
      'drawing_pin:view',
      'drawing_pin:create',
      'drawing_pin:edit',
      'blocker:view',
    ],
  });
  await page.route(
    (url) => url.pathname === SHEET_URL,
    (route) => route.fulfill({ contentType: 'application/pdf', body: sheet }),
  );
  const answer = (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.pathname.endsWith('/blockers')) {
      return route.fulfill({ json: { items: [BLOCKER], nextCursor: null } });
    }
    // The page asks for notes too; this story has none.
    if (url.pathname.endsWith('/notes')) {
      return route.fulfill({
        json: {
          revisionId: url.pathname.split('/revisions/')[1]?.split('/')[0],
          canvasFileId: null,
          editable: false,
          myDraftLayerId: null,
          data: [],
        },
      });
    }
    if (url.pathname.endsWith('/file')) {
      return route.fulfill({
        json: {
          url: `${url.origin}${SHEET_URL}`,
          expiresAt: '2027-01-01T12:00:00.000Z',
          filename: 'MT-AR-L05-202.pdf',
          contentType: 'application/pdf',
        },
      });
    }
    if (url.pathname.includes('/pins')) {
      if (method === 'GET') return route.fulfill({ json: listed(saved) });
      const pin = made(request.postDataJSON() as CreatePin, saved.length + 1);
      saved.splice(0, saved.length, pin);
      return route.fulfill({ status: method === 'POST' ? 201 : 200, json: pin });
    }
    return route.fulfill({ json: DETAIL });
  };
  await page.route(
    (url) =>
      url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/`) &&
      /\/(drawings|blockers|pins)(\/|$)/.test(url.pathname),
    answer,
  );
  return saved;
}

/** A phone draws the sheet only when asked. */
async function openSheet(page: Page) {
  await page.goto(DRAWING);
  const show = page.getByRole('button', { name: /^(Show the sheet|عرض المخطط)$/ });
  const canvas = page.getByRole('img', { name: /^(Sheet of|مخطط)/ });
  await expect(show.or(canvas).first()).toBeVisible();
  if (await show.isVisible()) await show.click();
  await expect(canvas).toBeVisible();
}

async function chooseBlocker(page: Page) {
  await page.getByRole('button', { name: 'Add a pin' }).click();
  await page.getByRole('combobox', { name: 'Blocker' }).selectOption(BLOCKER.id);
  await page.getByRole('button', { name: 'Choose its place' }).click();
}

const picture = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/pins-${name}.png`, fullPage: true });
};

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const size of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const) {
  test.describe(`a pin on a ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('is placed by a tap, kept, and opens its blocker', async ({ page }) => {
      const saved = await serve(page);
      await openSheet(page);
      await chooseBlocker(page);

      const surface = page.getByTestId('pin-placing');
      const box = await surface.boundingBox();
      if (!box) throw new Error('no sheet to tap');
      await surface.click({ position: { x: box.width * 0.25, y: 40 } });
      expect(saved).toHaveLength(0);
      await picture(page, `${size.name}-placing`);
      await page.getByRole('button', { name: 'Save the pin' }).click();

      const marker = page.getByRole('button', { name: /^Pin on MT1-BLK-0001/ }).first();
      await expect(marker).toBeVisible();
      expect(saved[0]?.x).toBeCloseTo(0.25, 2);
      await marker.click();
      await expect(page.getByRole('link', { name: 'Open the blocker' })).toHaveAttribute(
        'href',
        new RegExp(`/blockers/${BLOCKER.id}$`),
      );

      expect(await seriousViolations(page)).toEqual([]);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      expect(await outsideTheViewport(page)).toEqual([]);
      await picture(page, `${size.name}-chosen`);

      await switchToArabic(page);
      await expect(page.getByRole('link', { name: 'فتح المعوق' })).toBeVisible();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      expect(await outsideTheViewport(page)).toEqual([]);
      await picture(page, `${size.name}-arabic`);
    });
  });
}

test('is placed with the keyboard alone', async ({ page }) => {
  const saved = await serve(page);
  await openSheet(page);
  await chooseBlocker(page);

  // The sheet has taken the keys: the first Enter puts the pin in the middle of the view.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('pin-draft')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');

  await expect(page.getByRole('button', { name: /^Pin on MT1-BLK-0001/ }).first()).toBeVisible();
  expect(saved).toHaveLength(1);
});
