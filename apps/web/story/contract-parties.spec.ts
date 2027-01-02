import { expect, test, type Browser, type Page } from '@playwright/test';
import { pickParty } from './acts';

// The contract register against the real product: each party signs in, and nobody is sent the money
// of a contract its company is not a contracting party to, or that its role may not read. The
// contracts are written through the screens by the parties that would write them. The data is that
// of infra/story/contracts-seed.sql.

const PROJECT = '20000000-0000-4000-8000-000000000002';
const REGISTER = `/projects/${PROJECT}/contracts`;
const API = `/api/v1/projects/${PROJECT}/contracts`;
const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';
const SHOTS = process.env['SCREENSHOT_DIR'];

type Party = 'client' | 'consultant' | 'main' | 'second';

/** Amounts in whole dirhams that nothing else in the product could produce. */
const CONTRACTS = {
  main: { title: 'Main works', sum: 84_111_111 },
  services: { title: 'Building services', sum: 36_222_222 },
  lead: { title: 'Lead consultancy', sum: 4_333_333 },
  facade: { title: 'Facade subcontract', sum: 5_444_444 },
  climate: { title: 'Climate subcontract', sum: 2_555_555 },
} as const;
type Name = keyof typeof CONTRACTS;
const NAMES = Object.keys(CONTRACTS) as Name[];

/** Who is sent which amount (RULINGS §14, L-062): both contracting parties, with the right. */
const SEES: Readonly<Record<Party, readonly Name[]>> = {
  client: ['main', 'services', 'lead'],
  // The consultancy is the consultant's own, and still no consultant role reads an amount in R1.
  consultant: [],
  main: ['main', 'facade'],
  second: ['services', 'climate'],
};

const written = (dirhams: number) => dirhams.toLocaleString('en-US');

/** Every form an amount could take in an answer: minor units, dirhams, and written out. */
const tracesOf = (dirhams: number) => [String(dirhams), written(dirhams)];

interface Seat {
  readonly page: Page;
  /** The body of every answer of the data routes this browser received. */
  readonly answers: () => string;
}

const PORTAL = {
  client: 'Client',
  consultant: 'Consultant',
  main: 'Main contractor',
  second: 'Main contractor',
} as const satisfies Record<Party, string>;

async function signIn(browser: Browser, party: Party): Promise<Seat> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const bodies: string[] = [];
  // Read on the way through: a body the browser holds is gone once the page moves on. The data
  // routes only; those of the sign-in redirect, and carry no contract.
  await context.route('**/api/v1/**', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    bodies.push(body);
    await route.fulfill({ response, body });
  });
  await page.goto(REGISTER);
  await pickParty(page, PORTAL[party]);
  await expect(page.locator('#password')).toBeVisible();
  await page.locator('#username').fill(`contracts.${party}`);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Contracts' })).toBeVisible();
  return { page, answers: () => bodies.join('\n') };
}

interface NewContract {
  readonly kind: string;
  readonly performerLabel: RegExp;
  readonly performer: string;
  readonly under?: string;
}

async function create(page: Page, name: Name, input: NewContract) {
  const { title, sum } = CONTRACTS[name];
  await page.goto(REGISTER);
  await page.getByRole('button', { name: 'New contract' }).click();
  const dialog = page.getByRole('dialog', { name: 'New contract' });
  await dialog.getByRole('combobox', { name: 'Kind' }).selectOption({ label: input.kind });
  if (input.under !== undefined) {
    const parent = dialog.getByRole('combobox', { name: /^Under contract/ });
    const option = parent.locator('option', { hasText: input.under });
    await parent.selectOption((await option.getAttribute('value')) ?? '');
  }
  await dialog
    .getByRole('combobox', { name: input.performerLabel })
    .selectOption({ label: input.performer });
  await dialog.getByRole('textbox', { name: 'Title' }).fill(title);
  await dialog.getByRole('textbox', { name: 'Contract sum' }).fill(String(sum));
  await dialog.getByRole('button', { name: 'Create contract' }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect(page.getByText(written(sum))).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

test('the_parties_write_their_own_contracts', async ({ browser }) => {
  const client = await signIn(browser, 'client');
  const contractor = { kind: 'Main contract', performerLabel: /^Contractor/ };
  await create(client.page, 'main', { ...contractor, performer: 'Gulf Build Contracting' });
  await create(client.page, 'services', { ...contractor, performer: 'Palm Building Services' });
  await create(client.page, 'lead', {
    kind: 'Consultancy agreement',
    performerLabel: /^Consultant/,
    performer: 'Gulf Design Consultants',
  });

  const subcontract = { kind: 'Subcontract', performerLabel: /^Subcontractor/ };
  const main = await signIn(browser, 'main');
  await create(main.page, 'facade', {
    ...subcontract,
    under: 'Main works',
    performer: 'Glasswing Facades',
  });
  const second = await signIn(browser, 'second');
  await create(second.page, 'climate', {
    ...subcontract,
    under: 'Building services',
    performer: 'Quillon Climate',
  });
});

for (const party of Object.keys(SEES) as Party[]) {
  test(`is_sent_no_money_but_its_own_as_${party}`, async ({ browser }) => {
    const { page, answers } = await signIn(browser, party);
    const list = await page.request.get(`${API}?limit=200`);
    const { items } = (await list.json()) as { items: { id: string; title: string }[] };
    // Every participant reads every header and its parties, a subcontract's included (ADR-0005
    // Amendment 4): who is engaged is site information, what it costs is not.
    expect(items.map((item) => item.title).sort()).toEqual(
      NAMES.map((name) => CONTRACTS[name].title).sort(),
    );

    for (const name of NAMES) {
      const { title, sum } = CONTRACTS[name];
      const id = items.find((item) => item.title === title)?.id ?? '';
      const isShown = SEES[party].includes(name);
      await page.goto(`${REGISTER}/${id}`);
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Parties' })).toContainText('Employer');
      if (isShown) await expect(page.getByText(written(sum))).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('region', { name: 'Contract value' })).toHaveCount(
        isShown ? 1 : 0,
      );
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${party}-${name}.png`, fullPage: true });

      // Asked for directly, whatever the screen offers.
      const value = await page.request.get(`${API}/${id}/commercial`);
      expect([name, value.status()]).toEqual([name, isShown ? 200 : 403]);
      const body = await value.text();
      if (!isShown) for (const trace of tracesOf(sum)) expect(body).not.toContain(trace);
    }

    const received = answers();
    for (const name of NAMES.filter((candidate) => !SEES[party].includes(candidate))) {
      for (const trace of tracesOf(CONTRACTS[name].sum)) {
        expect(received, `${party} was sent the sum of ${name}`).not.toContain(trace);
      }
    }
    // The check can find an amount: the ones this party may read are there.
    for (const name of SEES[party]) expect(received).toContain(String(CONTRACTS[name].sum));
  });
}
