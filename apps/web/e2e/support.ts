import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';

/**
 * A fake API at the network edge: the browser makes real requests and the app is unchanged.
 * Shapes follow `@pm/contracts` (auth routes). Synthetic people and places only.
 */
export const DEV_DISPLAY_NAME = 'Dev User';
export const COMPANY = {
  organisationId: '0190c7a1-0000-7000-8000-00000000000a',
  name: 'Gulf Build',
};
export const SECOND_COMPANY = {
  organisationId: '0190c7a1-0000-7000-8000-00000000000b',
  name: 'Harbour Consult',
};
export const PROJECT = {
  projectId: '0190c7a1-0000-7000-8000-0000000000f1',
  name: 'Marina Tower',
  code: 'MT1',
  partyType: 'main_contractor',
  suspended: false,
};
const ALL_PERMISSIONS = ['wir:view', 'drawing:view'];

export interface ServerOptions {
  readonly signedIn?: boolean;
  readonly companies?: readonly { organisationId: string; name: string }[];
  /** `null`: the person has several companies and has not chosen one. */
  readonly organisationId?: string | null;
  readonly disabled?: readonly string[];
  readonly permissions?: readonly string[];
  readonly projects?: readonly (typeof PROJECT)[];
  /** The signed-in person's name, for pictures. */
  readonly displayName?: string;
}

export interface FakeServerState {
  signedIn: boolean;
  organisationId: string | null;
  /** Every change received, to check that it carried the CSRF header. */
  readonly changes: { path: string; csrf: string | undefined }[];
}

const notFound = { type: 'about:blank', title: 'Not found', status: 404, code: 'NOT_FOUND' };

export async function fakeServer(page: Page, options: ServerOptions = {}) {
  const companies = options.companies ?? [COMPANY];
  const state: FakeServerState = {
    signedIn: options.signedIn ?? false,
    organisationId:
      options.organisationId === undefined ? COMPANY.organisationId : options.organisationId,
    changes: [],
  };

  // By path, not by glob: the dev server's own modules live under `/src/api/`.
  const isApi = (url: URL) => url.pathname.startsWith('/api/');
  await page.route(isApi, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api/, '');
    if (request.method() !== 'GET') {
      state.changes.push({ path, csrf: request.headers()['x-pm-csrf'] });
    }

    if (path === '/auth/login') {
      state.signedIn = true;
      // The real server answers with redirects through the identity provider.
      return route.fulfill({
        status: 302,
        headers: { location: url.searchParams.get('return_to') ?? '/' },
      });
    }
    if (path === '/modules') return route.fulfill({ json: { disabled: options.disabled ?? [] } });
    if (path === '/auth/session') {
      return route.fulfill({
        json: state.signedIn
          ? {
              authenticated: true,
              user: {
                identityId: '0190c7a1-0000-7000-8000-000000000001',
                activeTenantId: '0190c7a1-0000-7000-8000-000000000002',
                userId: '0190c7a1-0000-7000-8000-000000000003',
                displayName: options.displayName ?? DEV_DISPLAY_NAME,
                locale: 'en',
                organisations: companies,
                organisationId: state.organisationId,
                companyPermissions: [],
              },
              idleExpiresAt: '2026-12-22T09:00:00.000Z',
              absoluteExpiresAt: '2026-12-22T20:00:00.000Z',
              acr: '1',
              authTime: '2026-12-22T08:00:00.000Z',
            }
          : { authenticated: false },
      });
    }
    if (path === '/auth/logout') {
      state.signedIn = false;
      return route.fulfill({ json: { idpLogout: 'ended' } });
    }
    if (path === '/auth/organisation') {
      const body = request.postDataJSON() as { organisationId: string };
      state.organisationId = body.organisationId;
      return route.fulfill({ json: body });
    }
    if (path === '/auth/projects')
      return route.fulfill({ json: { projects: options.projects ?? [PROJECT] } });
    if (path === `/auth/projects/${PROJECT.projectId}`) {
      return route.fulfill({
        json: {
          ...PROJECT,
          organisationId: state.organisationId ?? COMPANY.organisationId,
          permissions: options.permissions ?? ALL_PERMISSIONS,
        },
      });
    }
    return route.fulfill({
      status: 404,
      contentType: 'application/problem+json',
      json: { ...notFound, requestId: 'req-e2e' },
    });
  });

  return state;
}

/** The language control lives in the account menu. */
export async function switchToArabic(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Account menu/ }).click();
  await page.getByRole('button', { name: /Switch language to/ }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.keyboard.press('Escape');
}

export async function signIn(page: Page, options: ServerOptions = {}) {
  const state = await fakeServer(page, options);
  await page.goto('/');
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
  return state;
}

/** Unlike the jsdom tests, this includes colour contrast: a real browser computes the styles. */
export async function seriousViolations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

/**
 * Controls cut off at a side. Scroll width alone misses this in right-to-left and for open panels.
 * The navigation row and wide tables scroll on purpose, so they are left out.
 */
export async function outsideTheViewport(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('button, a, h1, p')]
      .filter(
        (element) =>
          !element.closest('nav, [role="region"]') && element.getClientRects().length > 0,
      )
      .filter((element) => {
        const box = element.getBoundingClientRect();
        // 1px wide: visually hidden text such as the skip link.
        return box.width > 1 && (box.left < -0.5 || box.right > window.innerWidth + 0.5);
      })
      .map((element) => element.textContent.trim()),
  );
}

/**
 * Makes changing the company answer as an action that needs a fresh sign-in would. No real
 * action asks for one yet, so this one stands in.
 */
export async function askForStepUp(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname === '/api/auth/organisation',
    (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/problem+json',
        json: {
          type: 'about:blank',
          title: 'Sign in again',
          status: 401,
          code: 'STEP_UP_REQUIRED',
          params: { acr: 'pm-password', maxAge: 300 },
          requestId: 'req-e2e',
        },
      }),
  );
}

/** Opens the account menu of a two-company person and takes the other company. */
export async function takeOtherCompany(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Account menu|قائمة الحساب/ }).click();
  await page.getByRole('button', { name: new RegExp(SECOND_COMPANY.name) }).click();
}
