import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { picture } from './acts.js';
import {
  BASE,
  change,
  CREATED,
  OK,
  PASSWORD,
  PROJECT,
  search,
  signIn,
  type Login,
} from './search-acts.js';

// Site blockers and inspection requests in search, through the API and on the screen. The place, the
// activity and the people are those of infra/story/contracts-seed.sql.

const PLACE = 'a0000000-0000-4000-8000-0000000000a1';
const ACTIVITY = 'a0000000-0000-4000-8000-0000000000b2';
const CONTRACTOR = '30000000-0000-4000-8000-000000000001';
const CONSULTANT = '30000000-0000-4000-8000-000000000002';
const WIDTHS = [390, 1440];

type Seats = readonly (readonly [Login, Page])[];

interface Made {
  readonly id: string;
  rowVersion: number;
}

async function raiseBlocker(page: Page): Promise<string> {
  const response = await change(page, `${BASE}/blockers`, {
    clientId: randomUUID(),
    blockedOrgId: CONTRACTOR,
    blockingOrgId: CONSULTANT,
    reasonCategory: 'information_missing',
    source: { kind: 'manual' },
    titleEn: 'Gypsum screed awaits levels',
    description: 'The datum of the lift lobby was not issued.',
    locationId: PLACE,
    neededBy: '2030-01-01',
    impactLevel: 'high',
  });
  expect(response.status(), await response.text()).toBe(CREATED);
  const { blockerId } = (await response.json()) as { blockerId: string };
  return blockerId;
}

/** A draft with its checklist answered, so that it can be sent. */
async function draftInspection(page: Page): Promise<Made> {
  const created = await change(page, `${BASE}/inspection-requests`, {
    disciplineCode: 'STR',
    wbsNodeId: ACTIVITY,
    locationNodeId: PLACE,
    noItpReason: 'Bituminous tanking before backfill',
    notes: 'Primer is dry.',
    lang: 'en',
  });
  expect(created.status(), await created.text()).toBe(CREATED);
  const draft = (await created.json()) as Made;

  const one = `${BASE}/inspection-requests/${draft.id}`;
  const detail = (await (await page.request.get(one)).json()) as {
    checklist: { itemKey: string }[] | { items: { itemKey: string }[] };
  };
  const list = Array.isArray(detail.checklist) ? detail.checklist : detail.checklist.items;
  const answered = await page.request.put(`${one}/checklist`, {
    data: { items: list.map(({ itemKey }) => ({ itemKey, answer: 'yes' })) },
    headers: {
      'x-pm-csrf': '1',
      origin: new URL(page.url()).origin,
      'if-match': `"${String(draft.rowVersion)}"`,
    },
  });
  expect(answered.status(), await answered.text()).toBe(OK);
  draft.rowVersion = ((await answered.json()) as Made).rowVersion;
  return draft;
}

/** Who is given a hit, who lists the record, and that the two are the same people. */
async function findsWhatItLists(
  seats: Seats,
  { words, register, id }: { words: string; register: string; id: string },
): Promise<Login[]> {
  const finders: Login[] = [];
  for (const [who, page] of seats) {
    const listing = await page.request.get(`${BASE}/${register}?limit=100`);
    const listed = listing.status() === OK && (await listing.text()).includes(id);
    const found = (await search(page, who, words)).length > 0;
    process.stdout.write(
      `${who} ${register} register -> ${String(listing.status())}, ${listed ? 'listed' : 'not listed'}\n`,
    );
    expect(found, `${who} "${words}"`).toBe(listed);
    if (found) finders.push(who);
  }
  return finders;
}

/** The page at phone and desk width, never wider than its window. */
async function look(page: Page, name: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    await expect.poll(overflow, { message: `${name} at ${String(width)} px` }).toBe(0);
    await picture(page, `${name}-${String(width)}`);
  }
}

const words = {
  en: {
    field: 'Search this project',
    inspections: /^Inspection requests/,
    blockers: /^Site blockers/,
    nothing: 'Nothing found',
    onlySome: 'No record holds all the words. These hold some of them.',
  },
  ar: {
    field: 'ابحث في هذا المشروع',
    inspections: /^طلبات الفحص/,
    blockers: /^معوقات الموقع/,
    nothing: 'لم يُعثر على شيء',
    onlySome: 'لا يوجد سجل يحتوي على كل الكلمات. هذه تحتوي على بعضها.',
  },
} as const;

async function onTheScreen(page: Page, query: string, language: keyof typeof words) {
  const box = page.getByRole('searchbox', { name: words[language].field });
  await box.fill(query);
  await box.press('Enter');
}

test('blockers and inspection requests are found by those who may open them', async ({
  browser,
}) => {
  expect(PASSWORD, 'Start the stack with scripts/story/run.py.').not.toBe('');
  const main = await signIn(browser, 'contracts.main');
  const consultant = await signIn(browser, 'contracts.consultant');
  const client = await signIn(browser, 'contracts.client');
  const rival = await signIn(browser, 'contracts.second');
  const seats: Seats = [
    ['contracts.main', main],
    ['contracts.consultant', consultant],
    ['contracts.client', client],
    ['contracts.second', rival],
  ];
  const errors: string[] = [];
  for (const [who, page] of seats) {
    page.on('pageerror', (error) => errors.push(`${who}: ${error.message}`));
  }

  const blockerId = await raiseBlocker(main);
  const inspection = await draftInspection(main);
  const inspections = {
    words: 'bituminous',
    register: 'inspection-requests',
    id: inspection.id,
  };

  // Every main contractor oversees the blockers of the project (blocker.visibility.ts).
  expect(
    await findsWhatItLists(seats, { words: 'gypsum', register: 'blockers', id: blockerId }),
  ).toEqual(['contracts.main', 'contracts.consultant', 'contracts.second']);
  // Not yet sent: the draft is its own company's.
  expect(await findsWhatItLists(seats, inspections)).toEqual(['contracts.main']);
  const sent = await change(
    main,
    `${BASE}/inspection-requests/${inspection.id}/submit`,
    { startsAt: '2030-01-07T06:00:00.000Z', endsAt: '2030-01-07T07:00:00.000Z' },
    inspection.rowVersion,
  );
  expect(sent.status(), await sent.text()).toBe(OK);
  expect(await findsWhatItLists(seats, inspections)).toEqual([
    'contracts.main',
    'contracts.consultant',
  ]);

  // The screen, in English and then in Arabic.
  await consultant.goto(`/projects/${PROJECT}`);
  await consultant
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Search' })
    .click();
  for (const language of ['en', 'ar'] as const) {
    const text = words[language];
    if (language === 'ar') {
      await consultant.setViewportSize({ width: 1440, height: 900 });
      await consultant.goto(`/projects/${PROJECT}/search`);
      await consultant.getByRole('button', { name: /العربية/ }).click();
      await expect(consultant.locator('html')).toHaveAttribute('dir', 'rtl');
    }

    // One word of each record: neither holds both, and the page says so.
    await onTheScreen(consultant, 'gypsum bituminous', language);
    await expect(consultant.getByText(text.onlySome)).toBeVisible();
    await expect(consultant.getByRole('region', { name: text.blockers })).toBeVisible();
    await expect(consultant.getByRole('region', { name: text.inspections })).toBeVisible();
    await expect(consultant.getByRole('heading', { name: text.nothing })).toBeHidden();
    await look(consultant, `search-partial-${language}`);

    const records = [
      ['gypsum', text.blockers, `/blockers/${blockerId}`],
      ['bituminous', text.inspections, `/quality/inspections/${inspection.id}`],
    ] as const;
    for (const [query, region, path] of records) {
      await onTheScreen(consultant, query, language);
      const group = consultant.getByRole('region', { name: region });
      await expect(group.getByRole('listitem')).toHaveCount(1);
      await look(consultant, `search-${query}-${language}`);
      await group.getByRole('link').first().click();
      await expect(consultant).toHaveURL(new RegExp(`${path}$`));
      await expect(consultant.getByRole('heading', { level: 1 })).toBeVisible();
      await consultant.goBack();
      await expect(group.getByRole('listitem')).toHaveCount(1);
    }

    await onTheScreen(consultant, 'pozzolanic', language);
    await expect(consultant.getByRole('heading', { name: text.nothing })).toBeVisible();
    await look(consultant, `search-nothing-${language}`);
    process.stdout.write(`contracts.consultant screen walked (${language})\n`);
  }

  // The other contractor is told of no inspection request on the screen either.
  await rival.goto(`/projects/${PROJECT}/search?q=bituminous`);
  await expect(rival.getByRole('heading', { name: words.en.nothing })).toBeVisible();
  expect(errors).toEqual([]);
});
