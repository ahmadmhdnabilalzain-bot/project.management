import { expect, test, type Page } from '@playwright/test';
import type { CorrespondenceDetail } from '@pm/contracts';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// Instructions and letters over a fake API with synthetic records. With SCREENSHOT_DIR set, the
// same run also writes the pictures used in the pull request.

const SHOTS = process.env['SCREENSHOT_DIR'];
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const WIDTHS = [390, 834, 1440] as const;

const instruction = (changes: Partial<CorrespondenceDetail> = {}): CorrespondenceDetail => ({
  id: id('0c0f1'),
  kind: 'engineer_instruction',
  reference: 'EI-MT1-0001',
  state: 'sent',
  subject: 'Raise the lift lobby ceiling on levels 3 to 9',
  body: 'Raise the ceiling of the lift lobbies to 2.70 m and coordinate the ducts below it.',
  lang: 'en',
  disciplineCode: 'ARC',
  locationNodeId: null,
  fromOrganisationId: id('0000b'),
  fromOrganisationName: 'Harbour Consult',
  toOrganisationId: id('0000a'),
  toOrganisationName: 'Gulf Build',
  copyTo: [{ organisationId: id('0000d'), name: 'Marina Estates' }],
  repliesToId: null,
  yourReference: 'Drawing ARC-RCP-210 D',
  replyBy: '2026-12-30',
  contractualNotice: true,
  noticeClause: '13.3',
  sentAt: '2026-12-15T06:00:00.000Z',
  acknowledgeBy: '2026-12-17',
  firstViewedAt: '2026-12-16T06:00:00.000Z',
  acknowledgedAt: null,
  acknowledgedByName: null,
  acknowledgementLate: true,
  replyLate: false,
  costEffect: null,
  timeEffect: null,
  closedAt: null,
  voidReason: null,
  rowVersion: 2,
  actions: [],
  createdAt: '2026-12-15T06:00:00.000Z',
  updatedAt: '2026-12-15T06:00:00.000Z',
  repliesTo: null,
  replies: [],
  ...changes,
});

interface Party {
  readonly record: CorrespondenceDetail;
  readonly permissions: readonly string[];
  readonly displayName: string;
}

const PARTIES: Readonly<Record<'contractor' | 'consultant' | 'developer', Party>> = {
  contractor: {
    record: instruction({ actions: ['acknowledge', 'reply'] }),
    permissions: ['correspondence:view', 'correspondence:create'],
    displayName: 'Mariam Haddad',
  },
  consultant: {
    record: instruction({ actions: ['void'] }),
    permissions: ['correspondence:view', 'correspondence:create'],
    displayName: 'Omar Nasser',
  },
  developer: {
    record: instruction({
      state: 'replied',
      acknowledgementLate: false,
      acknowledgedAt: '2026-12-17T06:00:00.000Z',
      acknowledgedByName: 'Mariam Haddad',
      timeEffect: true,
      costEffect: false,
      replies: [
        {
          id: id('0c0f2'),
          kind: 'letter',
          reference: 'LTR-MT1-0001',
          subject: 'Re: Raise the lift lobby ceiling',
          state: 'sent',
          fromOrganisationName: 'Gulf Build',
        },
      ],
    }),
    permissions: ['correspondence:view'],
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
    (url) => url.pathname === `${base}/correspondence-parties`,
    (route) =>
      route.fulfill({
        json: {
          companies: [{ organisationId: id('0000b'), name: 'Harbour Consult' }],
          kinds: ['letter', 'memo'],
        },
      }),
  );
  await page.route(
    (url) => url.pathname.startsWith(`${base}/correspondence`) && !url.pathname.endsWith('parties'),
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

const register = `/projects/${PROJECT.projectId}/document-control/correspondence`;
const one = `${register}/${instruction().id}`;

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
    test('reads the log and one instruction, in English and in Arabic', async ({ page }) => {
      await serve(page, setup);
      await page.goto(`${register}?view=all`);
      await expect(page.getByRole('link', { name: 'EI-MT1-0001' })).toBeVisible();
      await sweep(page, `correspondence-log-${party}`);
      await page.goto(one);
      await expect(page.getByRole('heading', { level: 1 })).toContainText('ceiling');
      await sweep(page, `correspondence-${party}`);
      await switchToArabic(page);
      await expect(page.getByRole('heading', { level: 2, name: 'التفاصيل' })).toBeVisible();
      await sweep(page, `correspondence-${party}-ar`);
    });
  });
}

test('the developer reads the thread and the effect, and can do nothing', async ({ page }) => {
  await serve(page, PARTIES.developer);
  await page.goto(one);

  await expect(page.getByText('Affects time', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /LTR-MT1-0001/ })).toBeVisible();
  for (const name of ['Send', 'Confirm receipt', 'Answer', 'Close', 'Withdraw', 'Edit']) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
});

test('the contractor confirms receipt with the keyboard alone', async ({ page }) => {
  await serve(page, PARTIES.contractor);
  await page.goto(one);
  sent.length = 0;

  await page.getByRole('button', { name: 'Confirm receipt', exact: true }).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Confirm receipt' });
  await sweep(page, 'correspondence-confirm');
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).focus();
  await page.keyboard.press('Enter');

  await expect(dialog).toBeHidden();
  expect(sent).toEqual([
    {
      path: `/api/v1/projects/${PROJECT.projectId}/correspondence/${instruction().id}/acknowledge`,
      body: {},
      version: '"2"',
    },
  ]);
});
