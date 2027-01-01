import { expect, test, type Browser, type Page } from '@playwright/test';
import { expand, getPaths, idsOf, Pool, tracesIn, type ApiDocument } from './api-walk';
import { CONTRACTS, NAMES, SEES, type Name } from './contract-money';

// The acceptance run (M01-5, demo design T-24 and T-26): every person signs in and opens every page
// of their navigation, then asks every read the API publishes, for every record anyone was answered.
// No answer may fail, and none may hold an amount that is not its reader's (L-039, L-062). The
// register walk has run before this and written the five contracts.

const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';
const FIRST = '20000000-0000-4000-8000-000000000001';
const SECOND = '20000000-0000-4000-8000-000000000002';
const PROJECTS = [FIRST, SECOND];
const SERVER_ERROR = 500;

/** What a route needs in its query to answer with records. */
const QUERIES: Readonly<Record<string, string>> = {
  '/v1/projects/{projectId}/search': '?q=subcontract',
};

interface Person {
  readonly login: string;
  readonly project: string;
  /** The contracts whose amount this person is answered. */
  readonly sees: readonly Name[];
}

const PEOPLE: readonly Person[] = [
  { login: 'contracts.client', project: SECOND, sees: SEES.client },
  { login: 'contracts.pmc', project: SECOND, sees: [] },
  { login: 'contracts.cost', project: SECOND, sees: [] },
  { login: 'contracts.consultant', project: SECOND, sees: SEES.consultant },
  { login: 'contracts.main', project: SECOND, sees: SEES.main },
  { login: 'contracts.second', project: SECOND, sees: SEES.second },
  { login: 'story.controller', project: FIRST, sees: [] },
  { login: 'story.manager', project: FIRST, sees: [] },
  { login: 'story.engineer', project: FIRST, sees: [] },
];

const SUMS = Object.fromEntries(NAMES.map((name) => [name, CONTRACTS[name].sum])) as Record<
  Name,
  number
>;

const pool = new Pool();
const reached = new Set<string>();

async function signIn(browser: Browser, { login, project }: Person): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`/projects/${project}`);
  await expect(page.locator('#password')).toBeVisible();
  await page.locator('#username').fill(login);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  return page;
}

const forbidden = ({ sees }: Person) =>
  Object.fromEntries(
    NAMES.filter((name) => !sees.includes(name)).map((name) => [name, SUMS[name]]),
  );

interface Walk {
  /** Addresses that answered 500 or above. */
  readonly failed: string[];
  /** Address and contract of every amount answered to somebody who may not read it. */
  readonly leaked: string[];
  /** The contracts whose amount was answered at all: proof that the walk can see one. */
  readonly seen: Set<Name>;
}

/** One read as one person: what went wrong or out, and which records it names. */
async function ask(page: Page, person: Person, template: string, address: string, found: Walk) {
  const answer = await page.request.get(`/api${address}${QUERIES[template] ?? ''}`);
  const body = await answer.text();
  if (answer.status() >= SERVER_ERROR) found.failed.push(`${answer.status()} ${address}`);
  for (const name of tracesIn(body, forbidden(person))) found.leaked.push(`${name} ${address}`);
  for (const name of tracesIn(body, SUMS)) found.seen.add(name);
  if (!answer.ok()) return;
  reached.add(template);
  if (answer.headers()['content-type']?.includes('json')) {
    pool.add(address, idsOf(JSON.parse(body)));
  }
}

const readsOf = async (page: Page) =>
  getPaths((await (await page.request.get('/api/openapi.json')).json()) as ApiDocument);

/** Every published read, shortest first, so that each list names the records of the next. */
async function walk(page: Page, person: Person): Promise<Walk> {
  const found: Walk = { failed: [], leaked: [], seen: new Set() };
  for (const template of await readsOf(page)) {
    for (const address of expand(template, PROJECTS, pool)) {
      await ask(page, person, template, address, found);
    }
  }
  return found;
}

test.describe.configure({ mode: 'serial' });

// A first pass by everybody fills the pool, so that the second asks each person for records that
// only somebody else was answered.
test('every_record_anybody_is_answered_is_known', async ({ browser }) => {
  for (const person of PEOPLE) await walk(await signIn(browser, person), person);
});

for (const person of PEOPLE) {
  test(`opens_every_page_of_their_navigation: ${person.login}`, async ({ browser }) => {
    const page = await signIn(browser, person);
    const faults: string[] = [];
    page.on('pageerror', (error) => faults.push(`script: ${error.message}`));
    page.on('response', (answer) => {
      if (answer.status() >= SERVER_ERROR) faults.push(`${answer.status()} ${answer.url()}`);
    });
    const navigation = page.getByRole('navigation', { name: 'Main navigation' });
    const links = await navigation
      .getByRole('link')
      .evaluateAll((all) => all.map((link) => link.getAttribute('href') ?? ''));
    expect(links.length).toBeGreaterThan(0);

    for (const link of [`/projects/${person.project}`, ...links]) {
      await page.goto(link);
      await expect(page.getByRole('heading', { level: 1 }), link).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expect.soft(page.getByRole('alert'), `${link} shows an error`).toHaveCount(0);
    }
    expect(faults).toEqual([]);
  });

  test(`is_answered_no_amount_but_their_own: ${person.login}`, async ({ browser }) => {
    const { failed, leaked, seen } = await walk(await signIn(browser, person), person);
    expect.soft(failed, 'answers of 500 or above').toEqual([]);
    expect(leaked, 'amounts answered to somebody who may not read them').toEqual([]);
    // Who may read an amount is answered it: the walk does reach the money.
    for (const name of person.sees) expect(seen).toContain(name);
  });
}

test('says_which_reads_it_did_not_reach', async ({ page }) => {
  const reads = await readsOf(page);
  const missed = reads.filter((template) => !reached.has(template));
  process.stdout.write(
    `Answered to somebody: ${reached.size} of ${reads.length} reads. Not proven by this run:\n` +
      `${missed.join('\n')}\n`,
  );
  // The money of a contract is what the run is for.
  expect(reached).toContain('/v1/projects/{projectId}/contracts/{contractId}/commercial');
});
