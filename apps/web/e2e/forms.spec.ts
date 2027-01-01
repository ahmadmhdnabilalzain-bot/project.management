import { expect, test, type Page } from '@playwright/test';
import { fakeServer, outsideTheViewport, PROJECT, seriousViolations } from './support';

// Filling in a checklist by thumb (M18-4b), over a fake API with synthetic records. With
// SCREENSHOT_DIR set, the same run also writes the pictures used in the pull request.

const ID = '0190c7a1-0000-7000-8000-0000000000a1';
const PLACE = '0190c7a1-0000-7000-8000-0000000000a3';
const text = (en: string, ar: string) => ({ en, ar });
const item = (key: string, en: string, ar: string) => ({
  key,
  type: 'check',
  label: text(en, ar),
  required: true,
  allowNa: true,
  note: 'required_on_fail',
});

const DOCUMENT = {
  schema: 1,
  key: 'hse.housekeeping_weekly',
  title: text('Weekly site housekeeping inspection', 'الفحص الأسبوعي لنظافة وترتيب الموقع'),
  kind: 'checklist',
  bind: { mode: 'standalone' },
  audience: { parties: ['contractor'] },
  sections: [
    {
      key: 'details',
      title: text('Details', 'التفاصيل'),
      fields: [
        {
          key: 'area',
          type: 'location',
          label: text('Area inspected', 'المنطقة المفحوصة'),
          required: true,
        },
      ],
    },
    {
      key: 'checks',
      title: text('Checks', 'بنود الفحص'),
      fields: [
        item('walkways', 'Walkways and stairs are clear', 'الممرات والسلالم خالية من العوائق'),
        item('waste', 'Waste is collected', 'النفايات مجمعة'),
      ],
    },
    {
      key: 'sign_off',
      title: text('Sign-off', 'الاعتماد'),
      fields: [
        {
          key: 'signature',
          type: 'signature',
          label: text('Inspector', 'المفتش'),
          methods: ['typed'],
          signerPermission: 'form_submission:submit',
          required: true,
        },
      ],
    },
  ],
};

const draft = {
  id: ID,
  ref: 'FRM-MT1-0001',
  status: 'draft',
  definitionId: '0190c7a1-0000-7000-8000-0000000000a4',
  versionId: '0190c7a1-0000-7000-8000-0000000000a2',
  versionNumber: 1,
  formKey: DOCUMENT.key,
  formKind: DOCUMENT.kind,
  title: DOCUMENT.title,
  revisionNo: 0,
  ownerOrgId: '0190c7a1-0000-7000-8000-00000000000a',
  locationNodeId: null,
  createdAt: '2026-12-20T08:00:00.000Z',
  submittedAt: null,
  rowVersion: 1,
  document: DOCUMENT,
  values: {},
  places: [{ id: PLACE, code: 'B1', nameEn: 'Block 1', nameAr: 'المبنى ١' }],
  revisions: [],
  isMine: true,
};

async function serve(page: Page) {
  await fakeServer(page, {
    signedIn: true,
    permissions: [
      'form_submission:view',
      'form_submission:create',
      'form_submission:edit',
      'form_submission:submit',
      'attachment:add',
    ],
    displayName: 'Mariam Haddad',
  });
  let held: Record<string, unknown> = draft;
  const base = `/api/v1/projects/${PROJECT.projectId}`;
  await page.route(
    (url) => url.pathname.startsWith(`${base}/form-`) || url.pathname === `${base}/attachments`,
    (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(base.length);
      if (path === '/attachments') return route.fulfill({ json: { items: [], nextCursor: null } });
      if (path === '/form-submissions' && request.method() === 'GET') {
        return route.fulfill({ json: { items: [held], nextCursor: null } });
      }
      if (path.endsWith('/values')) {
        const { values } = request.postDataJSON() as { values: object };
        held = { ...held, values, rowVersion: 2 };
      }
      if (path.endsWith('/signature-challenges')) {
        return route.fulfill({
          status: 201,
          json: {
            challengeId: '0190c7a1-0000-7000-8000-0000000000a5',
            ref: draft.ref,
            title: draft.title,
            subjectSha256: 'a'.repeat(64),
            intent: {
              code: 'certify',
              version: 1,
              textEn: 'I certify this record.',
              textAr: 'أقر بصحة هذا السجل.',
            },
            revisionNo: 1,
            files: [],
            expiresAt: '2026-12-20T09:00:00.000Z',
            signer: { nameEn: 'Mariam Haddad', nameAr: 'مريم حداد', roleKey: 'project_manager' },
          },
        });
      }
      if (path.endsWith('/submit')) {
        held = { ...held, status: 'submitted', revisionNo: 1, rowVersion: 3 };
      }
      return route.fulfill({ json: held });
    },
  );
}

const shots = process.env['SCREENSHOT_DIR'];

async function expectSound(page: Page) {
  expect(await seriousViolations(page)).toEqual([]);
  expect(await outsideTheViewport(page)).toEqual([]);
}

const picture = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
};

const form = `/projects/${PROJECT.projectId}/forms/${ID}`;

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });

  test('a checklist is filled in, signed and submitted by thumb', async ({ page }) => {
    await serve(page);
    await page.goto(form);
    await page.getByRole('combobox', { name: /Area inspected/ }).selectOption(PLACE);
    for (const radio of await page.getByRole('radio', { name: 'Yes' }).all()) await radio.tap();
    await expectSound(page);
    await picture(page, 'forms-fill-390');

    await page.getByRole('button', { name: 'Sign and submit' }).tap();
    const dialog = page.getByRole('dialog', { name: 'Sign and submit' });
    await dialog.getByRole('textbox').fill('Mariam Haddad');
    await expectSound(page);
    await picture(page, 'forms-sign-390');
    await dialog.getByRole('button', { name: 'Sign', exact: true }).tap();

    await expect(page.getByRole('button', { name: 'Correct this form' })).toBeVisible();
    await expectSound(page);
  });
});

test.describe('in Arabic on a desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 }, locale: 'ar' });

  test('the register and the form read right to left', async ({ page }) => {
    await serve(page);
    await page.goto(`/projects/${PROJECT.projectId}/forms`);
    await expect(page.getByRole('link', { name: 'FRM-MT1-0001' })).toBeVisible();
    await expectSound(page);
    await picture(page, 'forms-register-ar-1440');
    await page.goto(form);
    await expect(page.getByRole('radio', { name: 'نعم' }).first()).toBeVisible();
    await expectSound(page);
    await picture(page, 'forms-fill-ar-1440');
  });
});
