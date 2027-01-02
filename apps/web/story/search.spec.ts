import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  openFromRegisterAll,
  passTheCheck,
  pdf,
  pickParty,
  scannedPdf,
  submit,
  upload,
  type Party,
} from './acts.js';

// Search on the real stack: records are made through the product's routes, and each party asks the
// real API with its own signed-in browser. The people are those of infra/story/contracts-seed.sql.

const PROJECT = '20000000-0000-4000-8000-000000000002';
const BASE = `/api/v1/projects/${PROJECT}`;
const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';
const OK = 200;
const CREATED = 201;
const NOT_FOUND = 404;
const UNPROCESSABLE = 422;

type Login =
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

async function signIn(browser: Browser, person: Login): Promise<Page> {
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

async function change(page: Page, url: string, data: object, version?: number) {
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

interface Found {
  readonly total: number;
  readonly groups: readonly {
    readonly kind: string;
    readonly items: readonly { readonly ref: string | null; readonly titleEn: string | null }[];
  }[];
}

/** What a person is answered, as one line per hit, printed as the record of the walk. */
async function search(page: Page, who: Login, query: string, base = BASE): Promise<string[]> {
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

test('each party finds what it may open, and no more', async ({ browser }) => {
  expect(PASSWORD, 'Start the stack with scripts/story/run.py.').not.toBe('');
  const main = await signIn(browser, 'contracts.main');

  const parties = await main.request.get(`${BASE}/rfi-parties`);
  expect(parties.status(), await parties.text()).toBe(OK);
  const { addressees } = (await parties.json()) as {
    addressees: { organisationId: string; name: string }[];
  };
  const consultantOffice = addressees.find((one) => one.name === 'Gulf Design Consultants');
  expect(consultantOffice, JSON.stringify(addressees)).toBeDefined();

  const asked = {
    question: 'Which waterproofing membrane applies to the podium?',
    lang: 'en',
    disciplineCode: 'STR',
    addressedOrganisationId: consultantOffice?.organisationId,
  };
  const first = await change(main, `${BASE}/rfis`, { ...asked, subject: 'Podium membrane' });
  expect(first.status(), await first.text()).toBe(CREATED);
  const sent = (await first.json()) as { id: string; rowVersion: number };
  const issued = await change(main, `${BASE}/rfis/${sent.id}/issue`, {}, sent.rowVersion);
  expect(issued.status(), await issued.text()).toBe(OK);
  const second = await change(main, `${BASE}/rfis`, { ...asked, subject: 'Unsent parapet query' });
  expect(second.status(), await second.text()).toBe(CREATED);
  const draft = await change(main, `${BASE}/submittals`, {
    kind: 'mas',
    titleEn: 'Basalt cladding draft',
    titleAr: 'تكسية البازلت للواجهة',
    disciplineCode: 'ARC',
  });
  expect(draft.status(), await draft.text()).toBe(CREATED);

  const consultant = await signIn(browser, 'contracts.consultant');
  const client = await signIn(browser, 'contracts.client');
  const rival = await signIn(browser, 'contracts.second');

  // The writer finds its own records, sent or not, also by Arabic words typed another way.
  expect(await search(main, 'contracts.main', 'membrane')).toContain('rfi: Podium membrane');
  expect(await search(main, 'contracts.main', 'parapet')).toEqual(['rfi: Unsent parapet query']);
  expect(await search(main, 'contracts.main', 'البازلت')).toHaveLength(1);
  expect(await search(main, 'contracts.main', 'واجهه')).toHaveLength(1);

  // The consultant it was sent to finds the sent one, and neither draft.
  expect(await search(consultant, 'contracts.consultant', 'membrane')).toEqual([
    'rfi: Podium membrane',
  ]);
  expect(await search(consultant, 'contracts.consultant', 'parapet')).toEqual([]);
  expect(await search(consultant, 'contracts.consultant', 'basalt')).toEqual([]);

  // The client: what its register shows, whatever that is, never a draft.
  await search(client, 'contracts.client', 'membrane');
  expect(await search(client, 'contracts.client', 'parapet')).toEqual([]);
  expect(await search(client, 'contracts.client', 'basalt')).toEqual([]);

  // Another contractor on the same project is told nothing.
  await ['membrane', 'parapet', 'basalt', 'البازلت'].reduce(async (before, words) => {
    await before;
    expect(await search(rival, 'contracts.second', words), words).toEqual([]);
  }, Promise.resolve());

  // Search answers for the sent request what the party's own register answers.
  const seats = [
    ['contracts.main', main],
    ['contracts.consultant', consultant],
    ['contracts.client', client],
    ['contracts.second', rival],
  ] as const;
  await seats.reduce(async (before, [who, page]) => {
    await before;
    const register = await page.request.get(`${BASE}/rfis?limit=100`);
    const body = await register.text();
    const listed = register.status() === OK && body.includes(sent.id);
    process.stdout.write(
      `${who} register -> ${String(register.status())}, sent request ${listed ? 'listed' : 'not listed'}\n`,
    );
    const found = await search(page, who, 'membrane');
    expect(found.includes('rfi: Podium membrane'), who).toBe(listed);
  }, Promise.resolve());

  // On the screen: the menu leads to it, a result opens its record, and a draft stays unseen.
  await main.goto(`/projects/${PROJECT}`);
  await main
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Search' })
    .click();
  await main.getByRole('searchbox', { name: 'Search this project' }).fill('membrane');
  await main.getByRole('searchbox', { name: 'Search this project' }).press('Enter');
  await expect(main.getByRole('status')).toHaveText('2 results');
  await main.getByRole('link', { name: /Podium membrane/ }).click();
  await expect(main).toHaveURL(new RegExp(`/document-control/rfis/${sent.id}$`));
  await expect(main.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(main.getByRole('main')).toContainText('Podium membrane');
  await main.goBack();
  await expect(main.getByRole('status')).toHaveText('2 results');
  process.stdout.write('contracts.main screen: menu -> search -> record -> back\n');
  const unseen = [
    ['contracts.consultant', consultant],
    ['contracts.second', rival],
  ] as const;
  await unseen.reduce(async (before, [who, page]) => {
    await before;
    await page.goto(`/projects/${PROJECT}/search?q=parapet`);
    await expect(page.getByRole('heading', { name: 'Nothing found' }), who).toBeVisible();
    process.stdout.write(`${who} screen "parapet" -> Nothing found\n`);
  }, Promise.resolve());

  // A query that only leaves words out finds nothing, and a NUL is refused.
  expect(await search(main, 'contracts.main', '-zz')).toEqual([]);
  const nul = await main.request.get(`${BASE}/search?q=lo%00bby`);
  process.stdout.write(`contracts.main NUL in the query -> ${String(nul.status())}\n`);
  expect(nul.status()).toBe(UNPROCESSABLE);

  // A person of another project is not told that this one exists.
  const outsider = await signIn(browser, 'story.manager');
  const refused = await outsider.request.get(`${BASE}/search?q=membrane`);
  process.stdout.write(`story.manager (not on the project) -> ${String(refused.status())}\n`);
  expect(refused.status()).toBe(NOT_FOUND);
});

/** The project of the submittal story, where the contractor and its consultant have people. */
const TOWER = '/api/v1/projects/20000000-0000-4000-8000-000000000001';
const PANEL = 'Acoustic ceiling panel';
/** A person may search 30 times a minute: waiting for the worker asks well under that. */
const SLOWLY = { timeout: 90_000, intervals: [2_000, 5_000] };
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
/** A Word file of one line: "Mortar with pozzolana" and the Arabic for "stone façade". */
const WORD_FILE = Buffer.from(
  'UEsDBBQAAAAIAAAAIV4G8pnQggAAAKEAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbCWOSQ7CMAxFrxJlTx1YsEBJuqDcgAtYkTuITEoMKrcnoUv7/e9nPe7Biw+VuqVo5HlQcrT6+c1URSOxGrky5xtAdSsFrEPKFBuZUwnIbSwLZHQvXAguSl3BpcgU+cT9hrR6ohnfnsVjb+vD0upS3I9cVxmJOfvNITcMnYLV8H/C/gBQSwMEFAAAAAgAAAAhXvjjNYadAAAAvwAAABEAAAB3b3JkL2RvY3VtZW50LnhtbEXOQQ6CMBAF0Ks0rA01Llw0yA08RIUKJLTTTMdUuYDGixgSXHib4TZSXLh5P5PJ/EwRVQ3VxRpH4mp7F1Q8ZC2RV1KGqjVWhxy8ccvuDGg1LSM2MgLWHqEyIXSusb3cbbd7aXXnsrKI6gT1LaVPYILKIyBpFLGjVngYBui10xsxP/jF03znUfCbJ/7MTx7zQqaTJK761V+t/L9cfgFQSwECFAMUAAAACAAAACFeBvKZ0IIAAAChAAAAEwAAAAAAAAAAAAAAgAEAAAAAW0NvbnRlbnRfVHlwZXNdLnhtbFBLAQIUAxQAAAAIAAAAIV744zWGnQAAAL8AAAARAAAAAAAAAAAAAACAAbMAAAB3b3JkL2RvY3VtZW50LnhtbFBLBQYAAAAAAgACAIAAAAB/AQAAAAA=',
  'base64',
);

test('the words inside uploaded files are found by those who may read the files', async ({
  browser,
}) => {
  const controller = await signIn(browser, 'story.controller');
  await controller.goto(
    '/projects/20000000-0000-4000-8000-000000000001/document-control/submittals',
  );
  await controller.getByRole('button', { name: 'New submittal' }).click();
  const form = controller.getByRole('dialog', { name: 'New submittal' });
  await form.getByRole('textbox', { name: 'Title in English' }).fill(PANEL);
  await form.getByRole('combobox', { name: 'Discipline' }).selectOption({ index: 1 });
  await form.getByRole('textbox', { name: 'Specification section' }).fill('09 51 00');
  await form.getByRole('textbox', { name: 'Country of origin' }).fill('AE');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
  await openFromRegisterAll(controller, PANEL);
  const sheet = await pdf(browser, 'Honed travertine slab');
  await upload(controller, 'Data sheet', 'panel-data-sheet.pdf', sheet);
  await upload(controller, 'Compliance statement', 'panel-compliance.docx', WORD_FILE, DOCX);
  // A scan: its page is a picture, which the server has to read.
  const scan = await scannedPdf(browser, [
    'Calibration certificate of the anemometer',
    'خرسانة مسلحة',
  ]);
  await upload(controller, 'Test report', 'panel-test-report.pdf', scan);

  // The worker reads the files after they are ready, which takes a moment.
  const found = (page: Page, who: Login, words: string) => search(page, who, words, TOWER);
  const hit = [`submittal: ${PANEL}`];
  await ['travertine', 'pozzolana', 'واجهه', 'anemometer', 'خرسانه'].reduce(
    async (before, words) => {
      await before;
      await expect.poll(() => found(controller, 'story.controller', words), SLOWLY).toEqual(hit);
    },
    Promise.resolve(),
  );

  // Not yet sent: the consultant is told nothing of the draft or of its files.
  const engineer = await signIn(browser, 'story.engineer');
  expect(await found(engineer, 'story.engineer', 'travertine')).toEqual([]);
  expect(await found(engineer, 'story.engineer', 'pozzolana')).toEqual([]);
  expect(await found(engineer, 'story.engineer', 'anemometer')).toEqual([]);

  await submit(controller);
  const manager = await signIn(browser, 'story.manager');
  await passTheCheck(manager, PANEL);

  // Sent to the consultant: its search now reads the files it may open.
  await expect.poll(() => found(engineer, 'story.engineer', 'travertine'), SLOWLY).toEqual(hit);
  await expect.poll(() => found(engineer, 'story.engineer', 'anemometer'), SLOWLY).toEqual(hit);

  // A person of another project is answered nothing at all.
  const outsider = await signIn(browser, 'contracts.main');
  const refused = await outsider.request.get(`${TOWER}/search?q=travertine`);
  process.stdout.write(`contracts.main (not on the project) -> ${String(refused.status())}\n`);
  expect(refused.status()).toBe(NOT_FOUND);
});
