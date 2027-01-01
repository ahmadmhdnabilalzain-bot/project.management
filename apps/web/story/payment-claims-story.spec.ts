import { expect, test, type Browser, type Page } from '@playwright/test';
import { pickParty, picture, type Party as Portal } from './acts';

// A payment claim against the real product, from the contract to the payment, as each party that
// has a step in it and one company that has none. Only the contractor that raised it is ever sent
// the amount (L-062). Everything is written through the screens; the people and their roles are
// those of infra/story/contracts-seed.sql.

const PROJECT = '20000000-0000-4000-8000-000000000002';
const CONTRACTS = `/projects/${PROJECT}/contracts`;
const REGISTER = `/projects/${PROJECT}/payment-claims`;
const API = `/api/v1/projects/${PROJECT}`;
const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';

/** A title and an amount that nothing else in the stack uses. */
const TITLE = 'Works under claim';
const AMOUNT = '7,654,321';
const TRACES = ['7654321', AMOUNT];

type Who = 'client' | 'consultant' | 'main' | 'second';
const PORTAL: Readonly<Record<Who, Portal>> = {
  client: 'Client',
  consultant: 'Consultant',
  main: 'Main contractor',
  second: 'Main contractor',
};

interface Seat {
  readonly page: Page;
  /** The body of every answer of the data routes this browser received. */
  readonly answers: () => string;
}

async function signIn(browser: Browser, who: Who, path: string): Promise<Seat> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const bodies: string[] = [];
  await context.route('**/api/v1/**', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    bodies.push(body);
    await route.fulfill({ response, body });
  });
  await page.goto(path);
  await pickParty(page, PORTAL[who]);
  await page.locator('#username').fill(`contracts.${who}`);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  return { page, answers: () => bodies.join('\n') };
}

const isoDay = (daysFromNow: number) =>
  new Date(Date.now() + daysFromNow * 86_400_000).toISOString().slice(0, 10);

/** The button of the page, then the button of the dialog it opens. */
async function step(page: Page, action: string, fill?: (dialog: Page) => Promise<void>) {
  await page.getByRole('button', { name: action, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: action });
  await expect(dialog).toBeVisible();
  if (fill) await fill(page);
  await dialog.getByRole('button', { name: action, exact: true }).click();
  await expect(dialog).toBeHidden();
}

const stage = (page: Page, name: string) =>
  expect(page.getByRole('main').getByText(name, { exact: true }).first()).toBeVisible();

/** The page in both languages on a phone and a desktop: no sideways scroll, and a picture of it. */
async function inEveryShape(page: Page, name: string) {
  for (const language of ['en', 'ar'] as const) {
    if (language === 'ar') {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByRole('button', { name: 'العربية' }).click();
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    }
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${name} ${language} ${String(width)} scrolls sideways`).toBeLessThanOrEqual(
        0,
      );
      await picture(page, `claim-${name}-${language}-${String(width)}`);
    }
  }
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
}

test('a_claim_goes_from_the_contractor_to_payment_and_only_it_sees_the_amount', async ({
  browser,
}) => {
  const client = await signIn(browser, 'client', CONTRACTS);

  await test.step('the client writes the contract and names its engineer', async () => {
    const { page } = client;
    await page.getByRole('button', { name: 'New contract' }).click();
    const dialog = page.getByRole('dialog', { name: 'New contract' });
    await dialog.getByRole('combobox', { name: 'Kind' }).selectOption({ label: 'Main contract' });
    await dialog
      .getByRole('combobox', { name: /^Contractor/ })
      .selectOption({ label: 'Gulf Build Contracting' });
    await dialog.getByRole('textbox', { name: 'Title' }).fill(TITLE);
    await dialog.getByRole('textbox', { name: 'Contract sum' }).fill('90000000');
    await dialog.getByRole('button', { name: 'Create contract' }).click();
    await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();

    await page.getByRole('button', { name: 'Add a party' }).click();
    const party = page.getByRole('dialog', { name: 'Add a party' });
    await party.getByRole('combobox', { name: 'Role' }).selectOption({ label: 'Engineer' });
    await party
      .getByRole('combobox', { name: /^Company/ })
      .selectOption({ label: 'Gulf Design Consultants' });
    await party.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(party).toBeHidden();
    await expect(page.getByRole('region', { name: 'Parties' })).toContainText(
      'Gulf Design Consultants',
    );
  });

  const listed = await client.page.request.get(`${API}/contracts?limit=200`);
  const { items } = (await listed.json()) as {
    items: { title: string; reference: string }[];
  };
  const reference = items.find((item) => item.title === TITLE)?.reference ?? '';
  expect(reference).not.toBe('');
  const heading = `${reference} · claim 1`;

  const main = await signIn(browser, 'main', REGISTER);
  let claimPath = '';

  await test.step('the contractor records a claim, its amount, and submits it past due', async () => {
    const { page } = main;
    await page.getByRole('button', { name: 'New claim' }).click();
    const dialog = page.getByRole('dialog', { name: 'New claim' });
    await dialog.getByRole('combobox', { name: /^Main contract/ }).selectOption({
      label: reference,
    });
    await dialog.getByLabel('Period from').fill(isoDay(-75));
    await dialog.getByLabel('Period to').fill(isoDay(-45));
    await dialog.getByRole('button', { name: 'Create claim' }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    claimPath = new URL(page.url()).pathname;

    await page.getByRole('button', { name: 'Record the amount' }).click();
    const amount = page.getByRole('dialog', { name: 'Record the amount' });
    await amount.getByLabel('Amount (AED)').fill(AMOUNT);
    await amount.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('region', { name: 'Claimed amount' })).toContainText(AMOUNT);

    await step(page, 'Submit', async () => {
      await page.getByLabel('Payment due on').fill(isoDay(-14));
    });
    await stage(page, 'Submitted');
    await expect(page.getByRole('main')).toContainText(/\d+ days late/);
  });

  const claimId = claimPath.split('/').pop() ?? '';
  const amountRoute = `${API}/payment-claims/${claimId}/amount`;

  /** What a party that may not see the amount is shown, and what it is sent when it asks. */
  async function keptFrom({ page, answers }: Seat, who: Who) {
    await expect(page.getByRole('region', { name: 'Claimed amount' })).toHaveCount(0);
    const asked = await page.request.get(amountRoute);
    expect(asked.status(), `${who} asked for the amount`).toBeGreaterThanOrEqual(403);
    const body = await asked.text();
    for (const trace of TRACES) {
      expect(body).not.toContain(trace);
      expect(answers(), `${who} was sent the amount`).not.toContain(trace);
    }
  }

  const consultant = await signIn(browser, 'consultant', claimPath);

  await test.step('the consultant takes it into review and certifies it', async () => {
    const { page } = consultant;
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(page.getByRole('main')).toContainText(/\d+ days late/);
    await expect(page.getByRole('main')).toContainText('With Gulf Design Consultants');
    await keptFrom(consultant, 'consultant');
    await step(page, 'Take into review');
    await step(page, 'Certify');
    await stage(page, 'Certified');
    await keptFrom(consultant, 'consultant');
    await inEveryShape(page, 'consultant');
  });

  await test.step('the client approves it from its register', async () => {
    const { page } = client;
    await page.goto(REGISTER);
    const row = page.getByRole('row', { name: new RegExp(heading) });
    await expect(row).toContainText('Certified');
    await expect(row).toContainText(/\d+ days late/);
    await inEveryShape(page, 'register');
    await row.getByRole('link', { name: heading }).click();
    await keptFrom(client, 'client');
    await step(page, 'Approve');
    await stage(page, 'Client approved');
    await keptFrom(client, 'client');
    await inEveryShape(page, 'client');
  });

  await test.step('a contractor that is no party to the contract finds nothing', async () => {
    const second = await signIn(browser, 'second', REGISTER);
    await expect(second.page.getByText('No payment claims yet')).toBeVisible();
    for (const path of ['', '/amount']) {
      const asked = await second.page.request.get(`${API}/payment-claims/${claimId}${path}`);
      expect([path, asked.status()]).toEqual([path, 404]);
    }
    await second.page.goto(claimPath);
    await expect(second.page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    for (const trace of TRACES) expect(second.answers()).not.toContain(trace);
  });

  await test.step('the contractor records the payment, and nothing is late any more', async () => {
    const { page } = main;
    await page.goto(claimPath);
    await expect(page.getByRole('region', { name: 'Claimed amount' })).toContainText(AMOUNT);
    await inEveryShape(page, 'contractor');
    await step(page, 'Record payment', async () => {
      await page.getByLabel('Paid on').fill(isoDay(-1));
    });
    await stage(page, 'Paid');
    await expect(page.getByRole('main')).not.toContainText(/days late/);
  });

  // The check can find the amount: its own company was sent it.
  expect(main.answers()).toContain('765432100');
});
