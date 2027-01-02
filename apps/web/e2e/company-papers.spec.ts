import { expect, test, type Page } from '@playwright/test';
import { COMPANY, outsideTheViewport, seriousViolations, signIn, switchToArabic } from './support';

/** The company's own papers in a real browser. Synthetic people and companies only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const SUB = {
  organisationId: id('0aaaa'),
  name: 'Delta Steel Works',
  nameAr: 'دلتا لأعمال الحديد',
};
const PERSON = id('0b001');
const PERMISSIONS = [
  'worker:view',
  'worker:create',
  'worker:edit',
  'worker:view_identity',
  'person_document:view',
  'person_document:create',
  'person_document:edit',
  'company_document:view',
  'company_document:create',
  'company_document:edit',
  'expiry_watch:view',
];
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const page1 = <T>(data: readonly T[]) => ({ data, page: { limit: 50, nextCursor: null } });

const person = (tail: string, fullName: string, papers: object) => ({
  id: id(tail),
  fullName,
  subjectKind: 'worker',
  employerOrganisationId: SUB.organisationId,
  staffRoleId: id('0e001'),
  emirateProfile: 'dubai',
  status: 'active',
  rowVersion: 1,
  papers,
});
const imran = () =>
  person('0b001', 'Imran Qureshi', {
    onFile: 2,
    expired: 1,
    expiringSoon: 1,
    next: { documentTypeId: id('0d001'), expiryDate: inDays(-12) },
  });
const paper = (tail: string, typeId: string, expiryDate: string) => ({
  id: id(tail),
  personId: PERSON,
  documentTypeId: typeId,
  typeCode: 'P-PASSPORT',
  domain: 'identity',
  state: 'submitted',
  supersedesId: null,
  numberMask: '••••1905',
  issuingBody: 'ICP',
  issueDate: '2024-01-15',
  expiryDate,
  submittedAt: '2026-01-01T06:00:00.000Z',
  rowVersion: 2,
});
const type = (tail: string, code: string, nameEn: string, nameAr: string) => ({
  id: id(tail),
  code,
  nameEn,
  nameAr,
  subjectKind: code.startsWith('P-') ? 'person' : 'company',
  domain: 'identity',
  statusCategory: 'right_to_work',
  sensitivity: 'S2',
  health: false,
  hasNumber: true,
  numberRequired: false,
  hasExpiry: true,
  expirySource: 'own',
  externalOwner: null,
  defaultAlertOffsetsDays: [30],
  alertAudience: ['hr_officer'],
  emirateProfile: 'any',
  legalBasis: 'law',
  sourceRef: null,
  origin: 'system',
  active: true,
  rowVersion: 1,
});

async function open(page: Page) {
  await signIn(page, { companyPermissions: PERMISSIONS, permissions: [] });
  const sent: { path: string; body: unknown }[] = [];
  const isPapers = (url: URL) =>
    url.pathname.startsWith('/api/v1/organisations/') ||
    url.pathname.startsWith('/api/v1/compliance/');
  await page.route(isPapers, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() !== 'GET') {
      sent.push({ path, body: request.postDataJSON() as unknown });
      const made = { ...paper('0c009', id('0d001'), inDays(700)), state: 'draft', rowVersion: 1 };
      return route.fulfill({ status: path.endsWith('/submit') ? 200 : 201, json: made });
    }
    const json = path.endsWith('/held-companies')
      ? {
          data: [
            {
              organisationId: COMPANY.organisationId,
              name: COMPANY.name,
              nameAr: null,
              own: true,
              current: true,
              licenceExpiry: null,
            },
            { ...SUB, own: false, current: true, licenceExpiry: null },
          ],
        }
      : path.endsWith('/document-types')
        ? page1([
            type('0d001', 'P-PASSPORT', 'Passport', 'جواز السفر'),
            type('0d002', 'P-EID', 'Emirates ID', 'الهوية الإماراتية'),
            type('0d003', 'O-TRADE', 'Trade licence', 'الرخصة التجارية'),
          ])
        : path.endsWith('/staff-roles')
          ? page1([
              {
                id: id('0e001'),
                code: 'steel_fixer',
                nameEn: 'Steel fixer',
                nameAr: 'حدّاد تسليح',
                origin: 'system',
                departmentCode: 'construction',
                tier: 'trade',
                partyTypes: ['main_contractor'],
                sortOrder: 1,
              },
            ])
          : path.endsWith('/people')
            ? page1([
                imran(),
                person('0b002', 'Ravi Nair', {
                  onFile: 4,
                  expired: 0,
                  expiringSoon: 0,
                  next: { documentTypeId: id('0d002'), expiryDate: inDays(400) },
                }),
              ])
            : path.endsWith(`/people/${PERSON}`)
              ? imran()
              : path.endsWith('/documents')
                ? page1([
                    paper('0c001', id('0d001'), inDays(-12)),
                    paper('0c002', id('0d002'), inDays(40)),
                  ])
                : path.endsWith('/expiry-watch')
                  ? page1([
                      {
                        kind: 'person',
                        documentId: id('0c001'),
                        typeCode: 'P-PASSPORT',
                        expiryDate: inDays(-12),
                        companyOrganisationId: SUB.organisationId,
                        personId: PERSON,
                        personName: 'Imran Qureshi',
                      },
                      {
                        kind: 'company',
                        documentId: id('0f001'),
                        typeCode: 'O-TRADE',
                        expiryDate: inDays(25),
                        companyOrganisationId: SUB.organisationId,
                        personId: null,
                        personName: null,
                      },
                    ])
                  : page1([]);
    return route.fulfill({ json });
  });
  return sent;
}

const WIDTHS = [
  { width: 1440, height: 900 },
  { width: 834, height: 1112 },
  { width: 390, height: 844 },
];
const PAGES = [
  { name: 'people', path: '/company/people', heading: 'Staff papers', shows: 'Imran Qureshi' },
  {
    name: 'person',
    path: `/company/people/${PERSON}`,
    heading: 'Imran Qureshi',
    shows: 'Emirates ID',
  },
  {
    name: 'expiry',
    path: '/company/expiry',
    heading: 'Expiry and renewals',
    shows: 'Imran Qureshi',
  },
];

for (const viewport of WIDTHS) {
  test(`the pages fit and read at ${String(viewport.width)} wide, in both languages`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await open(page);
    for (const { name, path, heading, shows } of PAGES) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expect(page.getByRole('main').getByText(shows).first()).toBeVisible();
      expect(await outsideTheViewport(page), path).toEqual([]);
      expect(await seriousViolations(page), path).toEqual([]);
      await page.screenshot({
        path: testInfo.outputPath(`${name}-${String(viewport.width)}.png`),
        fullPage: true,
      });
    }
    await page.goto('/company/people');
    await switchToArabic(page);
    await expect(page.getByRole('heading', { level: 1, name: 'وثائق العاملين' })).toBeVisible();
    expect(await outsideTheViewport(page)).toEqual([]);
    expect(await seriousViolations(page)).toEqual([]);
    await page.screenshot({
      path: testInfo.outputPath(`people-ar-${String(viewport.width)}.png`),
      fullPage: true,
    });
  });
}

test('a paper is renewed with its new expiry date, by keyboard from the person', async ({
  page,
}) => {
  const sent = await open(page);
  await page.goto('/company/people');
  await page.getByRole('link', { name: 'Imran Qureshi' }).click();
  await page.getByRole('button', { name: 'Renew Passport' }).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Expiry date/).fill('2031-05-01');
  await dialog.getByRole('button', { name: 'Save and submit' }).click();
  await expect(dialog).toBeHidden();

  expect(sent.map((one) => one.path.split('/').at(-1))).toEqual(['renewals']);
  expect(sent[0]?.body).toMatchObject({ expiryDate: '2031-05-01', submit: true });
});

for (const viewport of [WIDTHS[0], WIDTHS[2]]) {
  if (viewport === undefined) continue;
  test(`the files of a paper fit and read at ${String(viewport.width)} wide, in both languages`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await open(page);
    const scan = (tail: string, filename: string, status: string) => ({
      id: id(tail),
      filename,
      contentType: 'application/pdf',
      sizeBytes: 20_000,
      status,
      refusalReason: null,
      createdAt: '2026-06-01T06:00:00.000Z',
    });
    const items = [
      scan('0f101', 'passport-first-page.pdf', 'clean'),
      scan('0f102', 'passport-visa-page-scanned-on-the-site-office-machine.pdf', 'quarantined'),
      scan('0f103', 'old.pdf', 'infected'),
    ];
    await page.route(
      (url) => url.pathname.endsWith('/scans'),
      (route) => route.fulfill({ json: { items } }),
    );
    for (const language of ['en', 'ar']) {
      await page.goto(`/company/people/${PERSON}`);
      if (language === 'ar') await switchToArabic(page);
      await page
        .getByRole('button', { name: language === 'ar' ? 'ملفات جواز السفر' : 'Files of Passport' })
        .click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText('passport-first-page.pdf')).toBeVisible();
      expect(await outsideTheViewport(page), language).toEqual([]);
      expect(await seriousViolations(page), language).toEqual([]);
      await page.screenshot({
        path: testInfo.outputPath(`files-${language}-${String(viewport.width)}.png`),
      });
    }
  });
}
