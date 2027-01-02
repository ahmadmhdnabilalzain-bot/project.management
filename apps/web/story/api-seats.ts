import { expect, type APIResponse, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// What the walks without screens share: one real sign-in per party on the permit project of
// infra/story/permits-seed.sql, and requests sent from that signed-in browser.

export const ORIGIN = 'https://127.0.0.1:10443';
export const PROJECT = '20000000-0000-4000-8000-000000000003';
export const API = `/api/v1/projects/${PROJECT}`;
export const BLOCK = (n: number) => `80000000-0000-4000-8000-00000000001${String(n)}`;
const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';

/** What was done and what was seen, for the pull request. */
export const seen = (line: string) => process.stdout.write(`SEEN ${line}\n`);

export type Method = 'POST' | 'PATCH' | 'PUT';

async function signIn(browser: Browser, party: string): Promise<Page> {
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
  await page.goto(`${ORIGIN}/my-work`);
  const field = page.locator('#password');
  await expect(field).toBeVisible();
  await page.locator('#username').fill(`permits.${party}`);
  try {
    await field.fill(PASSWORD);
    await page.locator('#kc-login').click();
    await expect(field).toBeHidden();
  } catch {
    await field.fill('').catch(() => undefined);
    throw new Error(`The identity provider did not sign permits.${party} in.`);
  }
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  return page;
}

const headers = (version?: number) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${randomUUID()}"`,
  ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
});

/** The signed-in browsers of one walk, by party. */
export function seats<Party extends string>(parties: readonly Party[]) {
  const pages = new Map<Party, Page>();
  const of = (party: Party): Page => {
    const page = pages.get(party);
    if (page === undefined) throw new Error(`Nobody signed in as ${party}.`);
    return page;
  };
  return {
    of,
    async signInAll(browser: Browser): Promise<void> {
      for (const party of parties) pages.set(party, await signIn(browser, party));
    },
    send: (party: Party, method: Method, url: string, data: object, version?: number) =>
      of(party).request.fetch(`${API}${url}`, { method, data, headers: headers(version) }),
    get: (party: Party, url: string) => of(party).request.get(`${API}${url}`),
  };
}

export async function expectStatus(response: APIResponse, status: number, what: string) {
  expect(response.status(), `${what}: ${await response.text()}`).toBe(status);
}
