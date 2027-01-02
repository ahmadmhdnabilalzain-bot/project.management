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
  entries: [],
  exampleRows: 0,
  faults: [
    { row: 7, column: 'responsible_org', code: 'UNKNOWN_COMPANY', params: {} },
    { row: 12, column: 'parent_code', code: 'UNKNOWN_PARENT', params: { node: 'STR/COLS' } },
  ],
};

/** As long as a trade licence may write it, with nowhere to break. */
const LONG_NAME = 'Alphabetacontracting'.repeat(4);

async function open(page: Page, companies: readonly (typeof GUEST)[] = [HOST, GUEST]) {
  await signIn(page, { companyPermissions: PERMISSIONS });
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/companies'),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/companies')) return route.fulfill({ json: page1(companies) });
      if (path.endsWith('/members')) return route.fulfill({ json: page1([]) });
      return route.fulfill({ json: page1([INVITATION]) });
    },
  );
  await page.route(
    (url) => url.pathname.endsWith('/stage'),
    (route) =>
      route.fulfill({
        json: {
          stage: 'design',
          earlyWorks: false,
          mayOpen: true,
          mayMarkEarlyWorks: false,
          submissionsOpen: false,
        },
      }),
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

/** How far an element's content or its own edge runs past the window. */
const overrun = (element: HTMLElement | SVGElement) => {
  const box = element.getBoundingClientRect();
  return Math.max(
    element.scrollWidth - element.clientWidth,
    Math.round(box.right - window.innerWidth),
    Math.round(-box.left),
    0,
  );
};

/** How many lines of text a control takes: its height over one line's. */
const linesOf = (element: HTMLElement | SVGElement) => {
  const range = document.createRange();
  range.selectNodeContents(element);
  return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
};

for (const width of [390, 1440]) {
  for (const language of ['en', 'ar'] as const) {
    test(`nothing hides or breaks at ${String(width)} in ${language}`, async ({ page }) => {
      const at = `${String(width)}-${language}`;
      await page.setViewportSize({ width, height: 900 });
      await open(page, [HOST, { ...GUEST, legalNameEn: LONG_NAME, legalNameAr: LONG_NAME }]);
      await page.goto('/set-up/companies');
      if (language === 'ar') await switchToArabic(page);
      await expect(page.getByRole('link', { name: LONG_NAME })).toBeVisible();
      expect(await outsideTheViewport(page)).toEqual([]);

      await page.getByRole('button', { name: /Add a company|إضافة شركة/ }).click();
      const dialog = page.getByRole('dialog');
      const kinds = dialog.getByRole('group').locator('div').last();
      // Every kind of company is in sight: no list that scrolls inside the dialog.
      expect(await kinds.evaluate((box) => box.scrollHeight - box.clientHeight)).toBe(0);
      expect(await kinds.evaluate((box) => getComputedStyle(box).overflowY)).toBe('visible');
      await shot(page, `add-company-${at}`);
      await page.keyboard.press('Escape');

      await page.getByRole('link', { name: LONG_NAME }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(LONG_NAME);
      expect(await outsideTheViewport(page)).toEqual([]);
      const crumb = page.getByRole('navigation').locator('[aria-current="page"]').last();
      expect(await crumb.evaluate(linesOf)).toBe(1);
      expect(await page.getByRole('heading', { level: 1 }).evaluate(overrun)).toBe(0);
      // Shortened, not run off the side: the whole name is still on the element.
      const edge = await crumb.evaluate((element) => element.getBoundingClientRect());
      expect(edge.left >= 0 && edge.right <= width).toBe(true);
      await expect(crumb).toHaveAttribute('title', LONG_NAME);
      await shot(page, `long-name-${at}`);

      await page.goto(`/set-up/projects/${PROJECT_RECORD.id}`);
      await page.getByRole('button', { name: /Move the stage|نقل المرحلة/ }).click();
      await page.getByRole('dialog').getByRole('combobox').selectOption('handover');
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await shot(page, `stage-${at}`);
      await page.keyboard.press('Escape');
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /Discard|تجاهل/ })
        .click();

      await page.goto(
        `/set-up/projects/${PROJECT_RECORD.id}/companies/${PARTICIPATION.participantId}`,
      );
      const takeOff = page.getByRole('button', { name: /Take off the project|إخراج من المشروع/ });
      await expect(takeOff).toBeVisible();
      expect(await takeOff.evaluate(linesOf)).toBe(1);
      // On a phone each person is on lines of their own, as in the other tables.
      await expect(page.getByRole('table')).toHaveClass(
        width === 390 ? /stack-rows/ : /^(?!.*stack)/,
      );
      expect(await outsideTheViewport(page)).toEqual([]);
      if (width === 390) {
        // The roles have their own lines: nothing of them is drawn over the buttons.
        const roles = await page.getByRole('cell').nth(1).boundingBox();
        const act = await takeOff.boundingBox();
        expect(act && roles && act.y >= roles.y + roles.height).toBe(true);
      }
      await shot(page, `seats-${at}`);

      await open(page, []);
      await page.goto('/set-up/companies');
      await expect(page.getByRole('cell').getByRole('button')).toBeVisible();
      await shot(page, `no-companies-${at}`);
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
      await page.getByLabel(/Choose a CSV|اختاروا ملف/).setInputFiles({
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
