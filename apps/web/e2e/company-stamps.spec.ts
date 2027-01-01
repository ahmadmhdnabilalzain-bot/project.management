import type { Stamp } from '@pm/contracts';
import { expect, test, type Page } from '@playwright/test';
import { COMPANY, outsideTheViewport, seriousViolations, signIn, switchToArabic } from './support';

/** The register of company stamps, for an administrator of the company. */
const SHOTS = process.env['SCREENSHOT_DIR'];
const id = (n: number) => `0190c7a1-0000-7000-8000-0000000005${String(n).padStart(2, '0')}`;

const PERMISSIONS = ['organisation:view', 'stamp:view', 'stamp:manage', 'stamp:revoke'];

/** One transparent pixel: the picture itself is not what this walk is about. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const STAMP: Stamp = {
  id: id(1),
  purpose: 'submission',
  name: 'Gulf Build company stamp for everything submitted',
  status: 'draft',
  revocationRequested: null,
  revocation: null,
  versions: [
    {
      versionNo: 1,
      status: 'current',
      textEn: 'Gulf Build Contracting and General Maintenance LLC',
      textAr: 'الخليج للبناء للمقاولات والصيانة العامة ذ.م.م',
      imageSha256: 'a'.repeat(64),
      createdAt: '2026-12-20T08:00:00.000Z',
      revocation: null,
    },
  ],
  signatories: [
    {
      userId: id(2),
      name: 'Amal Haddad',
      roleLabel: 'Document controller',
      validFrom: '2026-12-20T08:00:00.000Z',
      authorisedByName: 'Sami Al-Rahmani',
    },
  ],
  rowVersion: 2,
};

async function open(page: Page) {
  await signIn(page, { companyPermissions: PERMISSIONS });
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/org-stamp'),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/image')) {
        return route.fulfill({ body: PIXEL, contentType: 'image/png' });
      }
      if (path.endsWith('/org-stamp-candidates')) {
        return route.fulfill({
          json: { items: [{ userId: COMPANY.organisationId, name: 'Dina Karlsson' }] },
        });
      }
      return route.fulfill({ json: { items: [STAMP] } });
    },
  );
}

for (const width of [390, 1440]) {
  for (const language of ['en', 'ar'] as const) {
    test(`company stamps at ${String(width)} in ${language}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      await page.goto('/set-up/stamps');
      if (language === 'ar') await switchToArabic(page);
      await expect(page.getByRole('heading', { name: STAMP.name })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await shot(page, `stamps-${String(width)}-${language}`);

      // By keyboard: to the dialog, and out of it again with the focus back where it was.
      const authorise = page.getByRole('button', { name: /Authorise a person|تخويل شخص/ });
      await authorise.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await outsideTheViewport(page)).toEqual([]);
      await shot(page, `stamps-dialog-${String(width)}-${language}`);
      await page.keyboard.press('Escape');
      await expect(authorise).toBeFocused();
    });
  }
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}
