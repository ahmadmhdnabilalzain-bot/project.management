import {
  expect,
  test,
  type APIResponse,
  type Browser,
  type Page,
  type Response,
} from '@playwright/test';
import english from '../src/locales/en/common.json' with { type: 'json' };
import dashboard from '../src/locales/en/dashboard.json' with { type: 'json' };
import errors from '../src/locales/en/errors.json' with { type: 'json' };
import meetings from '../src/locales/en/meetings.json' with { type: 'json' };
import {
  childListsOf,
  expand,
  getPaths,
  idsOf,
  Pool,
  tracesIn,
  type ApiDocument,
} from './api-walk';
import { CONTRACTS, NAMES, SEES, type Name } from './contract-money';

// The acceptance run (M01-5, demo design T-24 and T-26): every person signs in and opens every page
// of their navigation, then asks every read the API publishes, for every record anyone was answered.
// Each is answered their project and its contracts, no answer may fail, and no answer or page may
// hold the amount of a contract that is not its reader's (L-039). The register walk has run before
// this and written the five contracts. No payment claim is in the data, so nothing is said of one.

const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';
const FIRST = '20000000-0000-4000-8000-000000000001';
const SECOND = '20000000-0000-4000-8000-000000000002';
const PROJECTS = [FIRST, SECOND];
const UNAUTHORIZED = 401;
const SERVER_ERROR = 500;
const OK = 200;
const FORBIDDEN = 403;
const TOO_MANY = 429;
/** What the screens say to somebody they turn away. A page in the menu is one its reader may open. */
const REFUSALS = [
  errors.code.NO_ACCESS,
  errors.code.NOT_FOUND,
  errors.status['404'],
  meetings.noAccessTitle,
  dashboard.updates.forbiddenTitle,
  dashboard.work.forbiddenTitle,
];
/** The product limits requests per minute (ADR-0011 D11), and this walk is quicker than a person. */
const ATTEMPTS = 3;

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

/** How long the product asks to be left alone, or 0 when it answered. */
const waitAskedBy = (answer: APIResponse | Response) =>
  answer.status() === TOO_MANY ? Number(answer.headers()['retry-after'] ?? 60) : 0;

/** One read, asked again once the limit allows: a read refused that way would go unchecked. */
async function read(page: Page, path: string): Promise<APIResponse> {
  for (let attempt = 1; ; attempt += 1) {
    const answer = await page.request.get(path);
    const seconds = waitAskedBy(answer);
    if (seconds === 0) return answer;
    expect(attempt, `${path} is refused for too many requests`).toBeLessThan(ATTEMPTS);
    await page.waitForTimeout(seconds * 1000);
  }
}

/** Opens a page from its address, and again if anything on it was refused by the limit. */
async function open(page: Page, link: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    let seconds = 0;
    const note = (answer: Response) => {
      seconds = Math.max(seconds, waitAskedBy(answer));
    };
    page.on('response', note);
    await page.goto(link);
    await page.waitForLoadState('networkidle');
    page.off('response', note);
    if (seconds === 0) return;
    expect(attempt, `${link} is refused for too many requests`).toBeLessThan(ATTEMPTS);
    await page.waitForTimeout(seconds * 1000);
  }
}

const forbidden = ({ sees }: Person) =>
  Object.fromEntries(
    NAMES.filter((name) => !sees.includes(name)).map((name) => [name, SUMS[name]]),
  );

interface Walk {
  /** Addresses that answered 401, or 500 and above. */
  readonly failed: string[];
  /** Address and contract of every amount answered to somebody who may not read it. */
  readonly leaked: string[];
  /** The contracts whose amount was answered at all: proof that the walk can see one. */
  readonly seen: Set<Name>;
}

/** One read as one person: what went wrong or out, and which records it names. */
async function ask(page: Page, person: Person, template: string, address: string, found: Walk) {
  const answer = await read(page, `/api${address}${QUERIES[template] ?? ''}`);
  const body = await answer.text();
  // 401 is a lost sign-in: every read after it would pass while checking nothing.
  if (answer.status() === UNAUTHORIZED || answer.status() >= SERVER_ERROR) {
    found.failed.push(`${answer.status()} ${address}`);
  }
  for (const name of tracesIn(body, forbidden(person))) found.leaked.push(`${name} ${address}`);
  for (const name of tracesIn(body, SUMS)) found.seen.add(name);
  if (!answer.ok()) return;
  reached.add(template);
  if (answer.headers()['content-type']?.includes('json')) {
    const json: unknown = JSON.parse(body);
    pool.add(address, idsOf(json));
    for (const [list, ids] of childListsOf(address, json)) pool.add(list, ids);
  }
}

const readsOf = async (page: Page) =>
  getPaths((await (await read(page, '/api/openapi.json')).json()) as ApiDocument);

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

/** Script errors and answers of 500 or above on this page, also ones the app gets over by asking again. */
function faultsOf(page: Page): string[] {
  const faults: string[] = [];
  page.on('pageerror', (error) => faults.push(`script: ${error.message}`));
  page.on('response', (answer) => {
    if (answer.status() >= SERVER_ERROR) faults.push(`${answer.status()} ${answer.url()}`);
  });
  return faults;
}

/** A page as its reader sees it: no error, no refusal, and no amount that is not theirs. */
async function check(page: Page, person: Person, link: string): Promise<void> {
  await open(page, link);
  await expect(page.getByRole('heading', { level: 1 }), link).toBeVisible();
  await expect.soft(page.getByRole('alert'), `${link} shows an error`).toHaveCount(0);
  await expect
    .soft(page.getByRole('heading', { name: english.notFound.title }), `${link} leads nowhere`)
    .toHaveCount(0);
  const text = await page.locator('body').innerText();
  for (const refusal of REFUSALS) {
    expect.soft(text, `${link} turns ${person.login} away`).not.toContain(refusal);
  }
  expect.soft(tracesIn(text, forbidden(person)), `${link} shows an amount`).toEqual([]);
}

/** The contracts of the person's project: all five on the second, none on the first. */
async function contractsOf(page: Page, { project }: Person) {
  const answer = await read(page, `/api/v1/projects/${project}/contracts?limit=200`);
  expect(answer.status(), 'the list of contracts').toBe(OK);
  const { items } = (await answer.json()) as { items: { id: string; title: string }[] };
  // A sixth contract fails here, and is not left unasked by a walk that opens five of a list.
  expect(items.map((item) => item.title).sort()).toEqual(
    (project === SECOND ? NAMES.map((name) => CONTRACTS[name].title) : []).sort(),
  );
  return items;
}

// Every person opens every page and asks every read, with the pauses the limit asks for.
test.describe.configure({ mode: 'serial', timeout: 15 * 60_000 });

// A first pass by everybody fills the pool, so that the second asks each person for records that
// only somebody else was answered.
test('every_record_anybody_is_answered_is_known', async ({ browser }) => {
  // What goes wrong or out here counts too: the second pass may not meet it again.
  for (const person of PEOPLE) {
    const { failed, leaked } = await walk(await signIn(browser, person), person);
    expect.soft(failed, `${person.login}: answers of 401, or 500 and above`).toEqual([]);
    expect.soft(leaked, `${person.login}: amounts they may not read`).toEqual([]);
  }
});

for (const person of PEOPLE) {
  // Without this a person who is refused everything passes the walk: a refusal holds no amount.
  test(`is_answered_their_project_and_its_contracts: ${person.login}`, async ({ browser }) => {
    const page = await signIn(browser, person);
    const faults = faultsOf(page);
    const project = await read(page, `/api/auth/projects/${person.project}`);
    expect(project.status(), 'their project').toBe(OK);
    const items = await contractsOf(page, person);
    for (const name of person.project === SECOND ? NAMES : []) {
      const id = items.find((item) => item.title === CONTRACTS[name].title)?.id ?? '';
      const sees = person.sees.includes(name);
      const address = `/api/v1/projects/${person.project}/contracts/${id}/commercial`;
      const value = await read(page, address);
      expect(value.status(), `the value of ${name}`).toBe(sees ? OK : FORBIDDEN);
      // The screen of the contract: its reader sees the amount there, nobody else does.
      await check(page, person, `/projects/${person.project}/contracts/${id}`);
      if (sees) {
        await expect(page.getByText(CONTRACTS[name].sum.toLocaleString('en-US'))).toBeVisible();
      }
    }
    expect(faults).toEqual([]);
  });

  test(`opens_every_page_of_their_navigation: ${person.login}`, async ({ browser }) => {
    const page = await signIn(browser, person);
    const faults = faultsOf(page);
    const navigation = page.getByRole('navigation', { name: 'Main navigation' });
    // The menu is whole once the project has said what this person may do, and the entries of the
    // areas have loaded.
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    // The entries of the areas load after the first screen, and a failed load leaves the menu
    // without them and everything else in place.
    await expect(navigation.locator('a[href*="/preview/"]').first()).toBeAttached();
    // Hidden ones too: a closed group of the menu still holds pages.
    const links = await navigation
      .getByRole('link', { includeHidden: true })
      .evaluateAll((all) => all.map((link) => link.getAttribute('href') ?? ''));
    expect(links.length).toBeGreaterThan(0);
    process.stdout.write(`${person.login}: ${links.length} pages in the menu\n`);

    for (const link of [`/projects/${person.project}`, ...links]) {
      await check(page, person, link);
    }
    expect(faults).toEqual([]);
  });

  test(`is_answered_no_amount_but_their_own: ${person.login}`, async ({ browser }) => {
    const { failed, leaked, seen } = await walk(await signIn(browser, person), person);
    expect.soft(failed, 'answers of 401, or 500 and above').toEqual([]);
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
