import type { ProgressOverview, SubmittalDetail } from '@pm/contracts';
import { expect, test, type Page } from '@playwright/test';
import { id, ROWS } from './drawing-data';
import { submittals } from './submittal-data';
import { COMPANY, fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// The front page of a project over a fake API with synthetic records. With SCREENSHOT_DIR set,
// the same run also writes the pictures used in the pull request.

const shots = process.env['SCREENSHOT_DIR'];
const OURS = COMPANY.organisationId;

/** A register with something in every part: waiting for us, late with others, decided. */
function register(language: 'en' | 'ar'): readonly SubmittalDetail[] {
  const [tile, drawing, draft] = submittals(language);
  if (!tile || !drawing || !draft) throw new Error('The submittal data changed.');
  const ar = language === 'ar';
  const consultant = ar ? 'الخليج للتصميم' : 'Gulf Design';
  const step = tile.reviewSteps.find((one) => one.status === 'open') ?? tile.reviewSteps[0];
  if (!step) throw new Error('The submittal data has no step.');
  const open = (organisationId: string, name: string, since: string, due: string) => [
    {
      ...step,
      status: 'open' as const,
      organisationId,
      organisationName: name,
      openedAt: `${since}T06:00:00.000Z`,
      dueAt: `${due}T06:00:00.000Z`,
      outcome: null,
      outcomeCode: null,
      decidedAt: null,
      choices: [],
    },
  ];
  const us = ar ? 'الخليج للبناء' : 'Gulf Build';
  const record = (
    tail: string,
    ref: string,
    titleEn: string,
    titleAr: string,
    state: SubmittalDetail['state'],
    reviewSteps: SubmittalDetail['reviewSteps'] = [],
  ): SubmittalDetail => ({
    ...tile,
    id: id(`0f9${tail}`),
    ref,
    titleEn,
    titleAr,
    state,
    outcomeCode: state === 'approved' ? 'A' : state === 'approved_with_comments' ? 'B' : null,
    outcome: null,
    reviewSteps,
  });
  return [
    record(
      '01',
      'MT-SHD-ST-031',
      'Level 6 slab reinforcement',
      'تسليح بلاطة الطابق 6',
      'in_review',
      open(OURS, us, '2026-12-12', '2026-12-19'),
    ),
    record(
      '02',
      'MT-MAS-EL-007',
      'Emergency light fittings',
      'وحدات إنارة الطوارئ',
      'in_review',
      open(OURS, us, '2026-12-20', '2026-12-29'),
    ),
    record(
      '03',
      'MT-SHD-AR-021',
      'Level 5 toilet block layout',
      'مخطط دورات المياه في الطابق 5',
      'in_review',
      open(id('0000b'), consultant, '2026-12-04', '2026-12-16'),
    ),
    record(
      '04',
      'MT-MAS-AR-014',
      'Porcelain floor tile to lift lobbies',
      'بلاط بورسلين لردهات المصاعد',
      'in_review',
      open(id('0000b'), consultant, '2026-12-10', '2026-12-24'),
    ),
    record('05', 'MT-MAS-AR-009', 'Door hardware', 'إكسسوارات الأبواب', 'approved'),
    record('06', 'MT-MAS-ME-003', 'Chilled water pipe', 'أنابيب المياه المبردة', 'approved'),
    record('07', 'MT-SHD-AR-018', 'Lobby ceiling', 'سقف الردهة', 'approved'),
    record('08', 'MT-MAS-AR-011', 'Gypsum board', 'ألواح الجبس', 'approved_with_comments'),
    record('09', 'MT-SHD-ME-012', 'Pump room layout', 'مخطط غرفة المضخات', 'returned'),
    draft,
  ];
}

const figures = (certifiedBp: number, claimedBp: number, plannedBp: number) => ({
  certifiedBp,
  claimedBp,
  plannedBp,
  svPoints: certifiedBp - plannedBp,
  adherenceBp: null,
  band: null,
});

function progress(language: 'en' | 'ar'): ProgressOverview {
  const names =
    language === 'ar'
      ? ['الأعمال التمهيدية', 'الهيكل الخرساني', 'أعمال البناء', 'الأعمال الكهروميكانيكية']
      : ['Substructure', 'Concrete frame', 'Blockwork', 'MEP services'];
  const values = [
    figures(10000, 10000, 10000),
    figures(6400, 6900, 7000),
    figures(2800, 3300, 3500),
    figures(1500, 1900, 2400),
  ];
  return {
    asOf: '2026-12-23',
    ...figures(4650, 5080, 5400),
    weightSetVersion: 1,
    baselineVersion: 1,
    packages: values.map((value, index) => ({
      wbsNodeId: id(`0e10${String(index)}`),
      code: `0${String(index + 1)}`,
      name: names[index] ?? '',
      ...value,
    })),
  };
}

async function serve(page: Page, language: 'en' | 'ar') {
  const records = register(language);
  await page.clock.setFixedTime('2026-12-23T06:00:00.000Z');
  await fakeServer(page, {
    signedIn: true,
    permissions: [
      'submittal:view',
      'submittal:create',
      'drawing:view',
      'progress:view',
      'project_stage:view',
      'contract:view',
    ],
    displayName: 'Mariam Haddad',
  });
  const base = `/api/v1/projects/${PROJECT.projectId}`;
  await page.route(
    (url) => url.pathname === `${base}/submittals`,
    (route) => {
      const url = new URL(route.request().url());
      const data =
        url.searchParams.get('filter[waitingOn]') === 'me'
          ? records.filter((one) =>
              one.reviewSteps.some((s) => s.status === 'open' && s.organisationId === OURS),
            )
          : records;
      return route.fulfill({ json: { data, page: { limit: 200, nextCursor: null } } });
    },
  );
  await page.route(
    (url) => url.pathname === `${base}/drawings`,
    (route) => route.fulfill({ json: { data: ROWS, page: { limit: 200, nextCursor: null } } }),
  );
  await page.route(
    (url) => url.pathname === `${base}/stage`,
    (route) =>
      route.fulfill({
        json: {
          stage: 'construction',
          earlyWorks: false,
          mayOpen: false,
          mayMarkEarlyWorks: false,
        },
      }),
  );
  await page.route(
    (url) => url.pathname === `${base}/contract-dates`,
    (route) =>
      route.fulfill({
        json: {
          contractId: '0190c7a1-0000-7000-8000-00000000e001',
          lastSeq: 1,
          initialCompletionDate: '2028-06-30',
          currentCompletionDate: '2028-06-30',
          adjustments: [],
        },
      }),
  );
  await page.route(
    (url) => url.pathname === `${base}/progress/overview`,
    (route) => route.fulfill({ json: progress(language) }),
  );
}

const sizes = [
  { name: 'laptop', width: 1440, height: 900 },
  { name: 'projector', width: 1920, height: 1080 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'phone', width: 390, height: 844 },
] as const;

for (const language of ['en', 'ar'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    for (const size of sizes) {
      test.describe(`${language}, ${scheme}, ${size.name}`, () => {
        test.use({
          viewport: { width: size.width, height: size.height },
          locale: language,
          colorScheme: scheme,
        });

        test('project overview: accessible and no sideways scroll', async ({ page }) => {
          await serve(page, language);
          await page.goto(`/projects/${PROJECT.projectId}`);
          await expect(page.locator('html')).toHaveAttribute(
            'dir',
            language === 'ar' ? 'rtl' : 'ltr',
          );
          await expect(page.locator('main table tbody tr').first()).toBeVisible();
          expect(await seriousViolations(page)).toEqual([]);
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          );
          expect(overflow).toBeLessThanOrEqual(0);
          expect(await outsideTheViewport(page)).toEqual([]);
          if (!shots) return;
          await page.mouse.move(0, 0);
          await page.screenshot({
            path: `${shots}/overview-${language}-${scheme}-${size.name}.png`,
            fullPage: true,
          });
        });
      });
    }
  }
}

test('a figure opens its list, by keyboard too', async ({ page }) => {
  await serve(page, 'en');
  await page.goto(`/projects/${PROJECT.projectId}`);
  const late = page.getByRole('link', { name: /Late with others/ });
  await late.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Late with other companies' })).toBeFocused();
  await page.getByRole('link', { name: /Submittals in review/ }).click();
  await expect(page).toHaveURL(/state=submitted%2Cin_review|state=submitted,in_review/);
});
