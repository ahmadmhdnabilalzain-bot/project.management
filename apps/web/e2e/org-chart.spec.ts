import type { OrgChart } from '@pm/contracts';
import { expect, test, type Page } from '@playwright/test';
import { outsideTheViewport, PROJECT, seriousViolations, signIn, switchToArabic } from './support';

/** Who is who on the project, for somebody who may change their own company's seats. */
const SHOTS = process.env['SCREENSHOT_DIR'];
const id = (n: number) => `0190c7a1-0000-7000-8000-0000000b${String(n).padStart(4, '0')}`;

const seat = (n: number, roleNameEn: string, roleNameAr: string, holder?: string) => ({
  id: id(100 + n),
  roleCode: `role_${String(n)}`,
  roleNameEn,
  roleNameAr,
  titleEn: null,
  titleAr: null,
  slotLabel: null,
  rowVersion: 1,
  contactAllowed: true,
  holders: holder
    ? [
        {
          id: id(200 + n),
          kind: 'contact' as const,
          name: holder,
          workPhone: n % 2 ? '+971 4 000 0000' : null,
          workEmail: `seat${String(n)}@example.com`,
          validFrom: '2026-12-01',
          contactVisibility: null,
          rowVersion: 1,
        },
      ]
    : [],
});

const company = (
  n: number,
  partyType: string,
  nameEn: string,
  nameAr: string,
  seats: ReturnType<typeof seat>[],
  extra: Partial<OrgChart['companies'][number]> = {},
): OrgChart['companies'][number] => ({
  participantId: id(n),
  nameEn,
  nameAr,
  partyType,
  recordOnly: false,
  mayEdit: false,
  roleIds: [],
  seats,
  gaps: [],
  members: [],
  ...extra,
});

const CHART: OrgChart = {
  roles: [{ id: id(300), code: 'planner', nameEn: 'Planner', nameAr: 'مخطط' }],
  companies: [
    company(1, 'developer', 'Cedar Plateau Developments LLC', 'هضبة الأرز للتطوير', [
      seat(1, 'Project director', 'مدير المشروع التنفيذي', 'Sami Al-Rahmani'),
    ]),
    company(2, 'lead_consultant', 'Alder and Finch Architects', 'ألدر وفينش للاستشارات', [
      seat(2, 'Design manager', 'مدير التصميم', 'Anouk Farouk'),
      seat(3, 'Document controller', 'مسؤول المستندات', 'Yusuf Takahashi'),
    ]),
    company(
      3,
      'main_contractor',
      'Ironbark Contracting LLC',
      'أيرونبارك للمقاولات',
      [
        seat(4, 'Project manager', 'مدير المشروع', 'Faris Delacroix'),
        seat(5, 'QA/QC engineer', 'مهندس الجودة', 'Dina Karlsson'),
        seat(6, 'Planner', 'مخطط'),
      ],
      {
        mayEdit: true,
        roleIds: [id(300)],
        gaps: [
          {
            roleCode: 'hse_officer',
            roleNameEn: 'HSE officer',
            roleNameAr: 'مسؤول السلامة',
            missing: 1,
            basis: 'practice',
          },
        ],
      },
    ),
    company(
      4,
      'domestic_subcontractor',
      'Meadowlark Ceilings and Partitions LLC',
      'ميدولارك للأسقف والقواطع',
      [],
      { recordOnly: true },
    ),
  ],
};

async function openChart(page: Page) {
  await signIn(page, { permissions: ['org_chart:view'] });
  await page.route(`**/projects/${PROJECT.projectId}/org-chart`, (route) =>
    route.fulfill({ json: CHART }),
  );
  await page.goto(`/projects/${PROJECT.projectId}/organisation`);
}

for (const language of ['en', 'ar'] as const) {
  for (const width of [1440, 834, 390]) {
    const tag = `${language}-${String(width)}`;

    test(`the organisation reads well (${tag})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openChart(page);
      if (language === 'ar') await switchToArabic(page);

      await expect(
        page.getByRole('heading', {
          name: language === 'ar' ? 'أيرونبارك للمقاولات' : 'Ironbark Contracting LLC',
        }),
      ).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/chart-${tag}.png`, fullPage: true });

      await page
        .getByRole('button', { name: language === 'ar' ? /تعيين شخص/ : /Put a person/ })
        .click();
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
    });
  }
}
