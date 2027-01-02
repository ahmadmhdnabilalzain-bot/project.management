import { randomUUID } from 'node:crypto';
import { expect, type Browser, type Page } from '@playwright/test';
import { pickParty, type Party } from './acts.js';

// What the walks of search share. Records are made through the product's routes, and each party asks
// the real API with its own signed-in browser. The people are those of infra/story/contracts-seed.sql.

export const PROJECT = '20000000-0000-4000-8000-000000000002';
export const BASE = `/api/v1/projects/${PROJECT}`;
export const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';
export const OK = 200;
export const CREATED = 201;
export const NOT_FOUND = 404;

export type Login =
  | 'story.controller'
  | 'story.engineer'
  | 'contracts.main'
  | 'contracts.consultant'
  | 'contracts.client'
  | 'contracts.second'
  | 'story.manager';

const PORTAL: Record<Login, Party> = {
  'story.controller': 'Main contractor',
  'story.manager': 'Main contractor',
  'story.engineer': 'Consultant',
  'contracts.main': 'Main contractor',
  'contracts.second': 'Main contractor',
  'contracts.consultant': 'Consultant',
  'contracts.client': 'Client',
};

export async function signIn(browser: Browser, person: Login): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/my-work');
  await pickParty(page, PORTAL[person]);
  const field = page.locator('#password');
  await expect(field).toBeVisible();
  await page.locator('#username').fill(person);
  try {
    await field.fill(PASSWORD);
    await page.locator('#kc-login').click();
    await expect(field).toBeHidden();
  } catch {
    // The report of a failure prints what a call was given and what a field holds.
    await field.fill('').catch(() => undefined);
    throw new Error(`The identity provider did not sign ${person} in.`);
  }
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  return page;
}

export async function change(page: Page, url: string, data: object, version?: number) {
  return page.request.post(url, {
    data,
    headers: {
      'x-pm-csrf': '1',
      origin: new URL(page.url()).origin,
      'idempotency-key': `"${randomUUID()}"`,
      ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
    },
  });
}

export interface Found {
  readonly total: number;
  readonly groups: readonly {
    readonly kind: string;
    readonly items: readonly { readonly ref: string | null; readonly titleEn: string | null }[];
  }[];
}

/** What a person is answered, as one line per hit, printed as the record of the walk. */
export async function search(
  page: Page,
  who: Login,
  query: string,
  base = BASE,
): Promise<string[]> {
  const response = await page.request.get(`${base}/search?q=${encodeURIComponent(query)}`);
  expect(response.status(), await response.text()).toBe(OK);
  const found = (await response.json()) as Found;
  const titles = found.groups.flatMap((group) =>
    group.items.map((item) => `${group.kind}: ${item.titleEn ?? item.ref ?? ''}`),
  );
  expect(found.total).toBe(titles.length);
  process.stdout.write(`${who} "${query}" -> ${titles.join(' | ') || 'nothing'}\n`);
  return titles;
}
