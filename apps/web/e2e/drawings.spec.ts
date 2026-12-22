import { expect, test, type Page } from '@playwright/test';
import { fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// The drawing register and one drawing, over a fake API with synthetic drawings. With
// SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const published = '2026-12-12T06:00:00.000Z';

const row = (
  index: number,
  ref: string,
  titleEn: string,
  titleAr: string,
  discipline: string,
  code: string | null,
) => ({
  id: id(`0d00${String(index)}`),
  ref,
  titleEn,
  titleAr,
  disciplineCode: discipline,
  drawingType: 'shop_drawing',
  phase: null,
  locationNodeId: null,
  originatorOrgId: id('0000a'),
  originatorName: 'Gulf Build',
  status: 'active',
  currentRevision: code
    ? { id: id('0c202'), code, statusCode: 'IFC', publishedAt: published }
    : null,
  rowVersion: 1,
  updatedAt: published,
  actions: [],
});

const ROWS = [
  row(1, 'MT-AR-L05-202', 'Level 5 toilet core layout', 'دورات المياه، الطابق 5', 'AR', 'C02'),
  row(2, 'MT-ST-L05-110', 'Level 5 slab reinforcement', 'تسليح بلاطة الطابق 5', 'ST', 'C01'),
  row(3, 'MT-ME-B01-034', 'Basement chilled water layout', 'المياه المبردة، القبو', 'ME', null),
];

const revision = (seq: number, container: string, reason: string) => ({
  id: id(`0c20${String(seq)}`),
  drawingId: ROWS[0]?.id,
  seq,
  code: `C0${String(seq)}`,
  container,
  statusCode: 'IFC',
  reasonForIssue: reason,
  issuedAt: published,
  publishedAt: published,
  archivedAt: null,
  archiveReason: container === 'archived' ? 'superseded' : null,
  supersededByRevisionId: null,
  rowVersion: 1,
  actions: [],
});

const DETAIL = {
  ...ROWS[0],
  revisions: [
    revision(2, 'published', 'Issued for construction'),
    revision(1, 'archived', 'Issued for construction'),
  ],
};

async function serveDrawings(page: Page) {
  await fakeServer(page, { signedIn: true, permissions: ['drawing:view', 'drawing:download'] });
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/projects/${PROJECT.projectId}/drawings`),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (!/drawings\/[^/]+$/.test(path)) {
        return route.fulfill({ json: { items: ROWS, nextCursor: 'next' } });
      }
      // A drawing whose revisions this company was not granted.
      return route.fulfill({
        json: path.endsWith('/closed') ? { ...DETAIL, revisions: [] } : DETAIL,
      });
    },
  );
}

const register = `/projects/${PROJECT.projectId}/document-control`;
const screens = [
  { name: 'register', path: register, ready: 'MT-ST-L05-110' },
  { name: 'drawing', path: `${register}/drawings/${String(ROWS[0]?.id)}`, ready: 'C01' },
  {
    name: 'superseded',
    path: `${register}/drawings/${String(ROWS[0]?.id)}?rev=${id('0c201')}`,
    ready: 'C01',
  },
  { name: 'closed', path: `${register}/drawings/closed`, ready: 'Drawings|المخططات' },
] as const;

const widths = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

const shots = process.env['SCREENSHOT_DIR'];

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
            await serveDrawings(page);
            await page.goto(screen.path);
            await expect(page.locator('html')).toHaveAttribute(
              'dir',
              language === 'ar' ? 'rtl' : 'ltr',
            );
            await expect(
              page.getByRole('link', { name: new RegExp(screen.ready) }).first(),
            ).toBeVisible();

            expect(await seriousViolations(page)).toEqual([]);
            const overflow = await page.evaluate(
              () => document.documentElement.scrollWidth - window.innerWidth,
            );
            expect(overflow).toBeLessThanOrEqual(0);
            expect(await outsideTheViewport(page)).toEqual([]);
            if (shots) {
              await page.screenshot({
                path: `${shots}/${screen.name}-${language}-${scheme}-${size.name}.png`,
                fullPage: true,
              });
            }
          });
        }
      });
    }
  }
}

test('from the register to a drawing and back to the current revision', async ({ page }) => {
  await serveDrawings(page);
  await page.goto(register);
  await page.getByRole('link', { name: 'MT-AR-L05-202' }).click();
  await page.getByRole('link', { name: /C01/ }).click();
  await expect(page.getByRole('alert')).toContainText('Superseded by C02');
  await page.getByRole('link', { name: 'Open C02' }).click();
  await expect(page.getByText('Current (rev C02)')).toBeVisible();
});
