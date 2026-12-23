import { expect, test, type Page } from '@playwright/test';
import type { RfiDetail } from '@pm/contracts';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// Requests for information for each party, over a fake API with synthetic records. With
// SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

const SHOTS = process.env['SCREENSHOT_DIR'];
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const WIDTHS = [390, 834, 1440] as const;

const request = (changes: Partial<RfiDetail> = {}): RfiDetail => ({
  id: id('0a0f1'),
  reference: 'RFI-MT1-0001',
  state: 'open',
  subject: 'Ceiling height conflict with the air duct, corridor L7',
  question: 'The chilled water duct runs 120 mm below the ceiling level shown. Which one governs?',
  lang: 'en',
  disciplineCode: 'ARC',
  locationNodeId: null,
  ownerOrganisationId: id('0000a'),
  addressedOrganisationId: id('0000b'),
  subcontractorOrganisationId: id('0000c'),
  ownerOrganisationName: 'Gulf Build',
  addressedOrganisationName: 'Harbour Consult',
  subcontractorOrganisationName: 'Cool Air Works',
  place: 'L7 corridor, grid B-3 to B-6',
  drawingRef: 'ARC-RCP-210 D',
  specSection: '09 51 00',
  answerDays: 7,
  dueDate: '2026-12-19',
  overdue: true,
  toBeSentAgain: false,
  pausedDays: 0,
  criticalPath: true,
  blockedDescription: 'Ceiling framing of the level 7 corridor',
  blockedFrom: '2026-12-18',
  costImpact: null,
  timeImpact: null,
  sentAt: '2026-12-12T06:00:00.000Z',
  answeredAt: null,
  closedAt: null,
  voidReason: null,
  rowVersion: 2,
  actions: [],
  answerFilesRecordId: null,
  entries: [],
  createdAt: '2026-12-12T06:00:00.000Z',
  updatedAt: '2026-12-12T06:00:00.000Z',
  ...changes,
});

const ANSWERED = request({
  state: 'answered',
  overdue: false,
  toBeSentAgain: false,
  costImpact: false,
  timeImpact: true,
  answeredAt: '2026-12-18T06:00:00.000Z',
  entries: [
    {
      id: id('0e0a1'),
      kind: 'answer',
      body: 'Keep the ceiling level and reroute the duct along grid B.',
      lang: 'en',
      organisationId: id('0000b'),
      organisationName: 'Gulf Design',
      createdAt: '2026-12-18T06:00:00.000Z',
      costImpact: false,
      timeImpact: true,
      filesRecordId: null,
    },
  ],
});

interface Party {
  readonly record: RfiDetail;
  readonly permissions: readonly string[];
  readonly displayName: string;
}

const PARTIES: Readonly<Record<'contractor' | 'consultant' | 'developer', Party>> = {
  contractor: {
    record: { ...ANSWERED, actions: ['close'] },
    permissions: ['rfi:view', 'rfi:create'],
    displayName: 'Mariam Haddad',
  },
  consultant: {
    record: request({ actions: ['requestClarification', 'answer'] }),
    permissions: ['rfi:view'],
    displayName: 'Omar Nasser',
  },
  developer: {
    record: { ...ANSWERED, costImpact: null, timeImpact: null },
    permissions: ['rfi:view'],
    displayName: 'Huda Saleh',
  },
};

const sent: { path: string; body: unknown; version: string | undefined }[] = [];

async function serve(page: Page, { record, permissions, displayName }: Party) {
  await page.clock.setFixedTime('2026-12-23T06:00:00.000Z');
  await fakeServer(page, { signedIn: true, permissions, displayName });
  const base = `/api/v1/projects/${PROJECT.projectId}`;
  await page.route(
    (url) => url.pathname.startsWith(`${base}/attachments`),
    (route) => route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route(
    (url) => url.pathname === `${base}/rfi-parties`,
    (route) =>
      route.fulfill({
        json: {
          addressees: [{ organisationId: id('0000b'), name: 'Harbour Consult' }],
          subcontractors: [{ organisationId: id('0000c'), name: 'Cool Air Works' }],
        },
      }),
  );
  await page.route(
    (url) => url.pathname.startsWith(`${base}/rfis`),
    (route) => {
      const asked = route.request();
      const url = new URL(asked.url());
      if (asked.method() !== 'GET') {
        sent.push({
          path: url.pathname,
          body: asked.postDataJSON(),
          version: asked.headers()['if-match'],
        });
        return route.fulfill({ json: record });
      }
      if (url.pathname.endsWith(`/${record.id}`)) return route.fulfill({ json: record });
      const waiting = url.searchParams.get('filter[waitingOn]') === 'me';
      const data = waiting && record.actions.length === 0 ? [] : [record];
      return route.fulfill({ json: { data, page: { limit: 50, nextCursor: null } } });
    },
  );
}

const register = `/projects/${PROJECT.projectId}/document-control/rfis`;
const one = `${register}/${request().id}`;

/** At each width: nothing runs off the side and nothing serious is wrong with it. */
async function sweep(page: Page, name: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => outsideTheViewport(page), `${name} at ${String(width)}`).toEqual([]);
    expect(await seriousViolations(page), `${name} at ${String(width)}`).toEqual([]);
    if (SHOTS) {
      await page.screenshot({ path: `${SHOTS}/${name}-${String(width)}.png`, fullPage: true });
    }
  }
}

for (const [party, setup] of Object.entries(PARTIES)) {
  test.describe(`the ${party}`, () => {
    test('reads the register and one request, in English and in Arabic', async ({ page }) => {
      await serve(page, setup);
      await page.goto(`${register}?view=all`);
      await expect(page.getByRole('link', { name: 'RFI-MT1-0001' })).toBeVisible();
      await sweep(page, `rfi-register-${party}`);
      await page.goto(one);
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Ceiling height');
      await sweep(page, `rfi-${party}`);
      await switchToArabic(page);
      await expect(page.getByRole('heading', { level: 2, name: 'السؤال' })).toBeVisible();
      await sweep(page, `rfi-${party}-ar`);
    });
  });
}

test('the developer is offered nothing to do and told nothing of time or cost', async ({
  page,
}) => {
  await serve(page, PARTIES.developer);
  await page.goto(one);

  await expect(page.getByText('Keep the ceiling level')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Print' })).toBeVisible();
  for (const name of ['Answer', 'Ask back', 'Close', 'Withdraw', 'Edit', 'Send']) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await expect(page.getByText('Effect on time and cost')).toHaveCount(0);
});

test('the consultant answers with the keyboard alone', async ({ page }) => {
  await serve(page, PARTIES.consultant);
  await page.goto(one);
  sent.length = 0;

  await page.getByRole('button', { name: 'Answer', exact: true }).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Answer the request' });
  await dialog.getByRole('textbox', { name: /Your answer/ }).focus();
  await page.keyboard.type('Reroute the duct.');
  await dialog.getByRole('checkbox', { name: 'It affects time' }).focus();
  await page.keyboard.press('Space');
  await dialog.getByRole('button', { name: 'Send the answer' }).focus();
  await page.keyboard.press('Enter');

  await expect(dialog).toBeHidden();
  expect(sent).toEqual([
    {
      path: `/api/v1/projects/${PROJECT.projectId}/rfis/${request().id}/answer`,
      body: { body: 'Reroute the duct.', lang: 'en', timeImpact: true, costImpact: false },
      version: '"2"',
    },
  ]);
});

test('the printed sheet holds the question and the answer, and no buttons', async ({ page }) => {
  await serve(page, PARTIES.contractor);
  await page.goto(one);
  await expect(page.getByText('Keep the ceiling level')).toBeVisible();

  await page.emulateMedia({ media: 'print' });

  await expect(page.getByText('The chilled water duct')).toBeVisible();
  await expect(page.getByText('Keep the ceiling level')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeHidden();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeHidden();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/rfi-printed.png`, fullPage: true });
});
