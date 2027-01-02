import type { ResponsibilityDirectory, ResponsibilityRowResponse } from '@pm/contracts';
import { expect, test, type Page } from '@playwright/test';
import { outsideTheViewport, PROJECT, seriousViolations, signIn, switchToArabic } from './support';

/** Who answers for what, for somebody who may change the entries. */
const SHOTS = process.env['SCREENSHOT_DIR'];
const id = (n: number) => `0190c7a1-0000-7000-8000-0000000d${String(n).padStart(4, '0')}`;

const company = (n: number, partyType: string, nameEn: string, nameAr: string) => ({
  participantId: id(n),
  organisationId: id(100 + n),
  partyType,
  nameEn,
  nameAr,
  canBeNamed: true,
});
const item = (n: number, code: string, nameEn: string, nameAr: string) => ({
  id: id(n),
  code,
  nameEn,
  nameAr,
  canBeChosen: true,
});

const DIRECTORY: ResponsibilityDirectory = {
  me: { organisationId: id(101), oversees: true, mayEdit: true },
  companies: [
    company(1, 'main_contractor', 'Ironbark Contracting LLC', 'أيرونبارك للمقاولات'),
    company(2, 'lead_consultant', 'Alder and Finch Architects', 'ألدر وفينش للاستشارات'),
  ],
  trades: [item(10, 'HVAC', 'Air conditioning and ventilation', 'التكييف والتهوية')],
  packages: [item(20, 'WP-FACADE', 'Facade and external cladding', 'الواجهات والتكسية الخارجية')],
  locations: [{ ...item(30, 'B1', 'Basement 1', 'القبو الأول'), parentId: null }],
  truncated: false,
  placesTruncated: false,
};

const row = (n: number, extra: Partial<ResponsibilityRowResponse>): ResponsibilityRowResponse => ({
  id: id(200 + n),
  projectId: PROJECT.projectId,
  kind: 'blocker_holder',
  tradeId: id(10),
  wbsNodeId: null,
  lbsNodeId: null,
  responsibleParticipantId: id(1),
  responsibleOrgId: id(101),
  note: null,
  status: 'active',
  retiredReason: null,
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  rowVersion: 1,
  ...extra,
});

const ROWS = [
  row(1, { lbsNodeId: id(30) }),
  row(2, { kind: 'escalation_contact', note: 'Ring before 9' }),
  row(3, {
    kind: 'default_reviewer',
    tradeId: null,
    wbsNodeId: id(20),
    responsibleParticipantId: id(2),
  }),
];

async function openMatrix(page: Page) {
  await signIn(page, { permissions: ['responsibility:view'] });
  const base = `**/projects/${PROJECT.projectId}/responsibility-rows`;
  await page.route(`${base}?*`, (route) =>
    route.fulfill({ json: { data: ROWS, page: { limit: 50, nextCursor: null } } }),
  );
  await page.route(`${base}/directory`, (route) => route.fulfill({ json: DIRECTORY }));
  await page.goto(`/projects/${PROJECT.projectId}/responsibility`);
}

for (const language of ['en', 'ar'] as const) {
  for (const width of [1440, 834, 390]) {
    const tag = `${language}-${String(width)}`;

    test(`who answers for what reads well (${tag})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openMatrix(page);
      if (language === 'ar') await switchToArabic(page);

      await expect(
        page.getByText(language === 'ar' ? 'ألدر وفينش للاستشارات' : 'Alder and Finch Architects'),
      ).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      if (SHOTS) {
        await page.screenshot({ path: `${SHOTS}/responsibility-${tag}.png`, fullPage: true });
      }

      await page
        .getByRole('button', { name: language === 'ar' ? 'إضافة سجل' : 'Add an entry' })
        .click();
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/responsibility-add-${tag}.png` });
    });
  }
}
