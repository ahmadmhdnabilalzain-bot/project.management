import { expect, test, type Page } from '@playwright/test';
import { COMPANY, outsideTheViewport, seriousViolations, signIn, switchToArabic } from './support';

const HOST = {
  id: COMPANY.organisationId,
  legalNameEn: 'Gulf Build',
  legalNameAr: 'الخليج للبناء',
  tradeLicenceNo: null,
  licenceExpiry: null,
  emirate: null,
  trn: null,
  partyTypes: ['developer'],
  isHost: true,
  canSignIn: true,
};
const GUEST = {
  ...HOST,
  id: '0190c7a1-0000-7000-8000-0000000000c2',
  legalNameEn: 'Example Contracting and General Maintenance',
  legalNameAr: 'المثال للمقاولات والصيانة العامة',
  partyTypes: ['main_contractor', 'enabling_contractor'],
  isHost: false,
};
const INVITATION = {
  invitationId: '0190c7a1-0000-7000-8000-0000000000d1',
  membershipId: '0190c7a1-0000-7000-8000-0000000000d2',
  userId: '0190c7a1-0000-7000-8000-0000000000d3',
  displayName: 'Sara Nasser',
  companyRoles: ['organisation_admin'],
  createdAt: '2026-12-20T08:00:00.000Z',
  expiresAt: '2026-12-27T08:00:00.000Z',
  expired: false,
};
const PERMISSIONS = [
  'organisation:view',
  'organisation:create',
  'user:view',
  'user:invite',
  'user:suspend',
  'invitation:view',
  'invitation:revoke',
  'project:create',
  'project:edit',
  'participant:view',
  'participant:invite',
  'participant:edit',
  'role:view',
  'role:assign',
];
const page1 = (data: readonly unknown[]) => ({ data, page: { limit: 100, nextCursor: null } });

const PROJECT_RECORD = {
  id: '0190c7a1-0000-7000-8000-0000000000e1',
  name: 'Creek Tower Residences Phase Two',
  code: 'CT02',
  stage: 'design',
};
const PARTICIPATION = {
  participantId: '0190c7a1-0000-7000-8000-0000000000e2',
  organisationId: GUEST.id,
  organisationName: GUEST.legalNameEn,
  organisationNameAr: GUEST.legalNameAr,
  partyType: 'main_contractor',
  status: 'invited',
  isHost: false,
  shortCode: 'EC',
  waitingFor: 'activation',
};

const SEAT = {
  projectMemberId: '0190c7a1-0000-7000-8000-0000000000f7',
  userId: '0190c7a1-0000-7000-8000-0000000000b2',
  displayName: 'Amal Haddad',
  roles: ['project_manager', 'lifting_supervisor_or_appointed_person'],
  mayGiveRole: true,
  removableRoles: ['project_manager', 'lifting_supervisor_or_appointed_person'],
  mayUnseat: true,
};

const PREVIEW = {
  added: 0,
  renamed: 0,
  companiesSet: 0,
  leavesWithoutCompany: 0,
  notInFile: 0,
  faultCount: 2,
  faults: [
    { row: 7, column: 'responsible_org', code: 'UNKNOWN_COMPANY', params: {} },
    { row: 12, column: 'parent_code', code: 'UNKNOWN_PARENT', params: { node: 'STR/COLS' } },
  ],
};

async function open(page: Page) {
  await signIn(page, { companyPermissions: PERMISSIONS });
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/companies'),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/companies')) return route.fulfill({ json: page1([HOST, GUEST]) });
      if (path.endsWith('/members')) return route.fulfill({ json: page1([]) });
      return route.fulfill({ json: page1([INVITATION]) });
    },
  );
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/project-register'),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/members')) return route.fulfill({ json: page1([SEAT]) });
      if (path.endsWith('/preview')) return route.fulfill({ json: PREVIEW });
      return route.fulfill({
        json: page1(path.endsWith('/participants') ? [PARTICIPATION] : [PROJECT_RECORD]),
      });
    },
  );
}

for (const width of [834, 1440]) {
  for (const language of ['en', 'ar'] as const) {
    test(`companies and one company at ${String(width)} in ${language}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await open(page);
      await page.goto('/set-up/companies');
      if (language === 'ar') await switchToArabic(page);
      await expect(page.getByRole('link', { name: /Gulf Build|الخليج/ })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await shot(page, `companies-${String(width)}-${language}`);

      await page.getByRole('link', { name: /Example Contracting|المثال/ }).click();
      await expect(page.getByText('Sara Nasser')).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await shot(page, `company-${String(width)}-${language}`);

      await page.getByRole('button', { name: /Invite an administrator|دعوة مدير/ }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      await shot(page, `invite-${String(width)}-${language}`);

      await page.goto(`/set-up/projects/${PROJECT_RECORD.id}`);
      await expect(page.getByRole('button', { name: /Activate|تفعيل/ })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await shot(page, `project-${String(width)}-${language}`);

      await page.goto(
        `/set-up/projects/${PROJECT_RECORD.id}/companies/${PARTICIPATION.participantId}`,
      );
      await expect(page.getByText('Amal Haddad')).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await shot(page, `seats-${String(width)}-${language}`);
    });
  }
}

test('a real Escape asks before it throws typed text away', async ({ page }) => {
  await open(page);
  await page.goto('/set-up/companies');
  await page.getByRole('button', { name: 'Add a company' }).click();
  const dialog = page.getByRole('dialog');
  const name = dialog.getByLabel(/Name in English/);
  await name.fill('New Works');

  // Twice: a browser closes a dialog on a repeated Escape without asking the page.
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('alert')).toHaveText('Discard what you entered?');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);

  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(name).toHaveValue('New Works');
  await expect(name).toBeFocused();

  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: 'Discard' }).click();
  await expect(dialog).toBeHidden();
});

/** A picture to look at, only when a folder is named for it. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env['SHOT_DIR'];
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` });
}

for (const width of [390, 834, 1440]) {
  for (const language of ['en', 'ar'] as const) {
    test(`the structure import at ${String(width)} in ${language}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await open(page);
      await page.goto(`/set-up/projects/${PROJECT_RECORD.id}/structure`);
      if (language === 'ar') await switchToArabic(page);
      await page.getByLabel(/File \(CSV|الملف/).setInputFiles({
        name: 'tree.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('code,parent_code,name_en,node_type'),
      });
      await page.getByRole('button', { name: /Check the file|فحص الملف/ }).click();
      await expect(page.getByText('STR/COLS', { exact: false })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await shot(page, `structure-${String(width)}-${language}`);
    });
  }
}
