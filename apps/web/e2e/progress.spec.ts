import { expect, test, type Page } from '@playwright/test';
import { COMPANY, fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// The progress page and the loading of a baseline over a fake API with synthetic records.

const shots = process.env['SCREENSHOT_DIR'];
const PERMISSIONS = ['progress:view', 'dashboard:view', 'schedule:import'];
const id = (n: number) => `0190c7a1-0000-7000-8000-0000000e${String(n).padStart(4, '0')}`;

const figures = (certifiedBp: number, claimedBp: number) => ({
  certifiedBp,
  claimedBp,
  plannedBp: 6085,
  svPoints: certifiedBp - 6085,
  adherenceBp: Math.round((certifiedBp / 6085) * 10_000),
  band: 'late' as const,
});

const PACKAGE = {
  wbsNodeId: id(1),
  code: 'STR',
  name: 'Superstructure',
  nameAr: 'الهيكل الإنشائي',
};

const tile = (widgetId: string, data: object) => ({
  widgetId,
  widgetVersion: 2,
  status: 'ready',
  data,
  meta: { source: 'live', computedAt: '2027-01-01T06:00:00.000Z', durationMs: 3 },
});

const ANSWERS: Record<string, object> = {
  'progress/overview': {
    asOf: '2027-01-01',
    ...figures(4700, 5200),
    weightSetVersion: 1,
    baselineVersion: 1,
    packages: [{ ...PACKAGE, ...figures(9200, 9500) }],
  },
  'progress/s-curve': {
    scope: 'project',
    dataDate: '2027-01-01',
    weightSetVersion: 1,
    baselineVersion: 1,
    computedAt: '2027-01-01T06:00:00.000Z',
    weeks: Array.from({ length: 60 }, (_, week) => {
      const past = week < 30;
      return {
        weekEnding: new Date(Date.UTC(2026, 5, 5 + week * 7)).toISOString().slice(0, 10),
        plannedBp: Math.min(10_000, week * 210),
        claimedBp: past ? week * 180 : null,
        certifiedBp: past ? week * 160 : null,
        svPoints: past ? week * -50 : null,
      };
    }),
  },
  'progress/nodes': {
    data: [
      {
        ...PACKAGE,
        hasChildren: false,
        weightBp: 2500,
        ...figures(9200, 9500),
        claimedEntryId: null,
        rowVersion: null,
      },
    ],
    page: { limit: 50, nextCursor: null },
  },
  'widgets/W36/data': tile('W36', {
    today: '2027-01-01',
    band: 'late',
    adherenceBp: 7724,
    handover: {
      plannedDate: '2027-10-18',
      forecastDate: '2027-11-07',
      calendarDays: 290,
      workingDays: 207,
      certifiedDate: null,
    },
    handoverHidden: false,
  }),
  'widgets/W37/data': tile('W37', {
    items: [
      {
        id: id(2),
        ruleKey: 'milestone.at_risk',
        severity: 'at_risk',
        subjectCode: 'MS-03',
        subjectName: 'MEP first fix complete',
        company: null,
        plannedDate: '2027-02-15',
        forecastDate: '2027-02-28',
        workingDaysLate: 9,
      },
    ],
    hasMore: false,
  }),
};

const imported = (status: string) => ({
  id: id(3),
  kind: 'programme',
  status,
  report:
    status === 'awaiting_file'
      ? null
      : {
          rowCount: 12,
          ignoredColumns: ['Budgeted Cost'],
          errors:
            status === 'invalid'
              ? [{ line: 4, column: 'planned_start', code: 'DATE_INVALID' }]
              : [],
          warnings: [],
        },
  baselineId: null,
  weightSetId: null,
  rowVersion: 1,
});

const stored = (status: string) => ({
  id: id(4),
  projectId: PROJECT.projectId,
  recordType: 'baseline_import',
  recordId: id(3),
  filename: 'programme.csv',
  contentType: 'text/csv',
  sizeBytes: 9,
  status,
  refusalReason: null,
  createdAt: '2027-01-01T06:00:00.000Z',
});

async function serve(page: Page, checked: 'valid' | 'invalid' = 'valid') {
  await page.clock.setFixedTime('2027-01-01T06:00:00.000Z');
  await fakeServer(page, {
    signedIn: true,
    permissions: PERMISSIONS,
    displayName: 'Noura Invented',
  });
  await page.route(
    (url) => url.pathname === `/api/auth/projects/${PROJECT.projectId}`,
    (route) =>
      route.fulfill({
        json: {
          ...PROJECT,
          partyType: 'main_contractor',
          organisationId: COMPANY.organisationId,
          permissions: PERMISSIONS,
        },
      }),
  );
  const base = `/api/v1/projects/${PROJECT.projectId}`;
  for (const [path, json] of Object.entries(ANSWERS)) {
    await page.route(
      (url) => url.pathname === `${base}/${path}`,
      (route) => route.fulfill({ json }),
    );
  }
  // The upload: a slot, the bytes to storage, the confirmation.
  await page.route(
    (url) => url.pathname === `${base}/baseline-imports`,
    (route) => route.fulfill({ status: 201, json: imported('awaiting_file') }),
  );
  await page.route(
    (url) => url.pathname === `${base}/attachments`,
    (route) =>
      route.fulfill({
        status: 201,
        json: {
          attachment: stored('pending_upload'),
          upload: {
            url: `${new URL(route.request().url()).origin}/stored`,
            method: 'PUT',
            headers: {},
            expiresAt: '2027-01-01T07:00:00.000Z',
          },
        },
      }),
  );
  await page.route(
    (url) => url.pathname === '/stored',
    (route) => route.fulfill({ status: 200 }),
  );
  await page.route(
    (url) => url.pathname === `${base}/attachments/${id(4)}/complete`,
    (route) => route.fulfill({ json: stored('clean') }),
  );
  await page.route(
    (url) => url.pathname === `${base}/baseline-imports/${id(3)}/validate`,
    (route) => route.fulfill({ json: imported(checked) }),
  );
  await page.route(
    (url) => url.pathname === `${base}/baseline-imports/${id(3)}/commit`,
    (route) => route.fulfill({ json: imported('committed') }),
  );
}

const fits = async (page: Page, name: string) => {
  expect(await seriousViolations(page)).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(await outsideTheViewport(page)).toEqual([]);
  if (!shots) return;
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
};

const csv = { name: 'programme.csv', mimeType: 'text/csv', buffer: Buffer.from('wbs_code\n') };

for (const language of ['en', 'ar'] as const) {
  for (const width of [390, 1440]) {
    test.describe(`${language}, ${String(width)} px`, () => {
      test.use({ viewport: { width, height: 900 }, locale: language });

      test('progress: tiles, curve and table fit the screen', async ({ page }) => {
        await serve(page);
        await page.goto(`/projects/${PROJECT.projectId}/progress`);
        await expect(page.locator('html')).toHaveAttribute(
          'dir',
          language === 'ar' ? 'rtl' : 'ltr',
        );
        await expect(page.getByText('MEP first fix complete')).toBeVisible();
        await expect(page.locator('main table tbody tr').first()).toBeVisible();
        await expect(page.locator('main svg path').first()).toBeVisible();
        await fits(page, `progress-${language}-${String(width)}`);
      });

      test('baseline: a checked file is saved as a draft', async ({ page }) => {
        await serve(page);
        await page.goto(`/projects/${PROJECT.projectId}/progress/import`);
        await page.locator('input[type=file]').setInputFiles(csv);
        await page.locator('main form button[type=submit]').click();
        const save = page.getByRole('button', { name: /Save as a draft|حفظ كمسودة/ });
        await expect(save).toBeVisible();
        await fits(page, `import-${language}-${String(width)}`);
        await save.click();
        await expect(page.getByText(/Saved as a draft|حُفظ كمسودة/)).toBeVisible();
      });

      test('baseline: a file with a fault cannot be saved', async ({ page }) => {
        await serve(page, 'invalid');
        await page.goto(`/projects/${PROJECT.projectId}/progress/import`);
        await page.locator('input[type=file]').setInputFiles(csv);
        await page.locator('main form button[type=submit]').click();
        await expect(page.getByText('planned_start')).toBeVisible();
        await expect(page.getByRole('button', { name: /Save as a draft|حفظ كمسودة/ })).toHaveCount(
          0,
        );
        await fits(page, `import-faults-${language}-${String(width)}`);
      });
    });
  }
}
