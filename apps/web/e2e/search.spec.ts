import { expect, test, type Page } from '@playwright/test';
import type { SearchResponse } from '@pm/contracts';
import {
  fakeServer,
  outsideTheViewport,
  PROJECT,
  seriousViolations,
  switchToArabic,
} from './support';

// The search page over a fake API with synthetic records, on a phone and a laptop, in both
// languages. With SCREENSHOT_DIR set, the same run writes the pictures used in the pull request.

const SHOTS = process.env['SCREENSHOT_DIR'];
const WIDTHS = [390, 1440] as const;
const PAGE = `/projects/${PROJECT.projectId}/search`;
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

const hit = (tail: string, ref: string | null, titleEn: string, titleAr: string | null = null) => ({
  id: id(tail),
  ref,
  titleEn,
  titleAr,
  snippet: [
    { text: 'The ', match: false },
    { text: 'waterproofing', match: true },
    { text: ' of the podium slab follows section 07 13 00.', match: false },
  ],
  updatedAt: '2026-12-12T06:00:00.000Z',
});

const FOUND: SearchResponse = {
  total: 9,
  groups: [
    {
      kind: 'drawing',
      total: 1,
      items: [hit('0d001', 'ARC-DET-310', 'Podium waterproofing details', 'تفاصيل عزل القاعدة')],
    },
    {
      kind: 'rfi',
      total: 7,
      items: [
        hit('0a001', 'RFI-MT1-0007', 'Waterproofing at the podium expansion joint'),
        hit('0a002', null, 'Termination height of the waterproofing upstand at the planters'),
        { ...hit('0a003', 'RFI-MT1-0002', 'Drain outlets on the podium slab'), partial: true },
      ],
    },
    {
      kind: 'blocker',
      total: 1,
      items: [{ ...hit('0b001', 'SB-MT1-0003', 'Screed not dry'), snippet: null }],
    },
  ],
};

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await fakeServer(page, { signedIn: true, permissions: ['rfi:view', 'drawing:view'] });
  await page.route(
    (url) => url.pathname.endsWith('/search') && url.pathname.startsWith('/api/'),
    (route) => route.fulfill({ json: FOUND }),
  );
  await page.goto(PAGE);
}

for (const width of WIDTHS) {
  test(`search by keyboard at ${String(width)} px, in both languages`, async ({ page }) => {
    await open(page, width);

    const box = page.getByRole('searchbox', { name: 'Search this project' });
    await box.fill('waterproofing');
    await box.press('Enter');

    await expect(page.getByRole('status')).toHaveText('9 results');
    const rfis = page.getByRole('region', { name: /Requests for information/ });
    await expect(rfis.getByRole('link', { name: 'Show all 7' })).toBeVisible();
    await expect(rfis.locator('mark').first()).toHaveText('waterproofing');
    await expect(rfis.getByRole('heading', { name: 'Holds only some of the words' })).toBeVisible();
    expect(await outsideTheViewport(page)).toEqual([]);
    expect(await seriousViolations(page)).toEqual([]);
    if (SHOTS) {
      await page.screenshot({ path: `${SHOTS}/search-en-${String(width)}.png`, fullPage: true });
    }

    await switchToArabic(page);
    await expect(page.getByRole('heading', { level: 1, name: 'البحث' })).toBeVisible();
    await expect(page.getByRole('region', { name: /المخططات/ })).toContainText(
      'تفاصيل عزل القاعدة',
    );
    expect(await outsideTheViewport(page)).toEqual([]);
    expect(await seriousViolations(page)).toEqual([]);
    if (SHOTS) {
      await page.screenshot({ path: `${SHOTS}/search-ar-${String(width)}.png`, fullPage: true });
    }
  });
}
