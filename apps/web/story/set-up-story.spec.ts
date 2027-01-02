import { expect, test, type Browser, type Page } from '@playwright/test';
import { outsideTheViewport, seriousViolations, switchToArabic } from '../e2e/support';
import { picture } from './acts';

// Setting an installation up, from an empty database, as a client would: the first administrator's
// link from the operator's command, then every step on the screens. Four real sign-ins, the real
// API, worker and identity provider. No row is put into the database
// (`scripts/story/run.py set-up-test`).

const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';
const FIRST_LINK = process.env['STORY_FIRST_LINK'] ?? '';

/** People of the story realm, each with a verified address. */
const HOST = 'contracts.client';
const CONSULTANT = 'contracts.consultant';
const CONTRACTOR = 'contracts.main';
const ENGINEER = 'story.manager';
type Person = typeof HOST | typeof CONSULTANT | typeof CONTRACTOR | typeof ENGINEER;

const HOST_COMPANY = 'Creek Developments';
const CONSULTING = 'Harbour Consultants';
const BUILDER = 'Gulf Build';
const BUILDER_AR = 'الخليج للبناء';

const PHONE_WIDTH = 390;
const DESK_WIDTH = 1440;
const HEIGHT = 900;
const DESK = { width: DESK_WIDTH, height: HEIGHT };
/** The server's two ways to refuse: forbidden, or no word that the thing exists. */
const REFUSED = [403, 404];

/** The consultant and the contractor. */
const BOTH = 2;

const faults: string[] = [];
const people = new Map<Person, Page>();
let projectPath = '';

const pageOf = (person: Person): Page => {
  const page = people.get(person);
  if (!page) throw new Error(`${person} has not signed in.`);
  return page;
};

const dialogOf = (page: Page) => page.getByRole('dialog');
const heading = (page: Page) => page.getByRole('main').getByRole('heading', { level: 1 });

/** Opens the link in a browser of the person's own and signs in at the identity provider. */
async function accept(browser: Browser, person: Person, link: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (error) => faults.push(`${person}: ${error.message}`));
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) {
      faults.push(`${person}: ${message.text()}`);
    }
  });
  await page.goto(link);
  await page.getByRole('button', { name: 'Sign in to accept' }).click();
  await expect(page.locator('#password')).toBeVisible();
  await page.locator('#username').fill(person);
  try {
    await page.locator('#password').fill(PASSWORD);
    await page.locator('#kc-login').click();
    await expect(page.locator('#password')).toBeHidden();
  } catch {
    // The report of a failure prints what a field holds.
    await page
      .locator('#password')
      .fill('')
      .catch(() => undefined);
    throw new Error(`The identity provider did not sign ${person} in.`);
  }
  // Accepts "Account menu, Huda Karim"; rejects "Main navigation".
  await expect(page.getByRole('button', { name: /Account menu/ })).toBeVisible();
  people.set(person, page);
  return page;
}

/** Makes the invitation the open dialog is for, and gives back its one-time link. */
async function linkFor(page: Page, name: string, email: string): Promise<string> {
  const dialog = dialogOf(page);
  await dialog.getByLabel('Name', { exact: false }).first().fill(name);
  await dialog.getByLabel('Email address').fill(email);
  await dialog.getByRole('button', { name: 'Make the link' }).click();
  const link = await dialog.getByLabel('Link', { exact: true }).inputValue();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
  return link;
}

async function addCompany(page: Page, name: string, type: string, nameAr?: string) {
  await page.getByRole('button', { name: 'Add a company' }).click();
  const dialog = dialogOf(page);
  await dialog.getByLabel('Name in English').fill(name);
  if (nameAr) await dialog.getByLabel('Name in Arabic').fill(nameAr);
  await dialog.getByRole('checkbox', { name: type, exact: true }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('link', { name })).toBeVisible();
}

async function appoint(page: Page, company: string) {
  await page.getByRole('button', { name: 'Appoint a company' }).click();
  const dialog = dialogOf(page);
  await dialog.getByLabel('Company', { exact: false }).first().selectOption({ label: company });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

/** The page as a person on a phone and on a desk sees it, with nothing cut off or unreadable. */
const PHONE = { width: PHONE_WIDTH, height: HEIGHT };

async function looksRight(page: Page, name: string) {
  for (const width of [PHONE_WIDTH, DESK_WIDTH]) {
    await page.setViewportSize({ width, height: HEIGHT });
    await expect(heading(page)).toBeVisible();
    expect(await outsideTheViewport(page), `${name} at ${String(width)}`).toEqual([]);
    expect(await seriousViolations(page), `${name} at ${String(width)}`).toEqual([]);
    await picture(page, `${name}-${String(width)}`);
  }
}

test.describe.configure({ mode: 'serial' });

test('the host accepts the first link and puts companies and a project on record', async ({
  browser,
}) => {
  const host = await accept(browser, HOST, FIRST_LINK);
  await host.getByRole('link', { name: 'Set-up' }).click();
  await expect(host.getByRole('link', { name: HOST_COMPANY })).toBeVisible();

  await test.step('Escape asks before typed text is thrown away', async () => {
    await host.getByRole('button', { name: 'Add a company' }).click();
    await dialogOf(host).getByLabel('Name in English').fill('Typed and kept');
    await host.keyboard.press('Escape');
    await host.keyboard.press('Escape');
    await expect(dialogOf(host).getByRole('alert')).toHaveText('Discard what you entered?');
    await dialogOf(host).getByRole('button', { name: 'Keep editing' }).click();
    await expect(dialogOf(host).getByLabel('Name in English')).toHaveValue('Typed and kept');
    await host.keyboard.press('Escape');
    await dialogOf(host).getByRole('button', { name: 'Discard' }).click();
    await expect(dialogOf(host)).toBeHidden();
  });

  await addCompany(host, CONSULTING, 'Lead consultant');
  await addCompany(host, BUILDER, 'Main contractor', BUILDER_AR);
  await looksRight(host, 'companies');

  await host.getByRole('link', { name: 'Projects', exact: true }).last().click();
  await host.getByRole('button', { name: 'Create a project' }).click();
  await dialogOf(host).getByLabel('Project name').fill('Creek Tower');
  await dialogOf(host).getByLabel('Project code').fill('CT01');
  await dialogOf(host).getByRole('button', { name: 'Save' }).click();
  await host.getByRole('link', { name: 'Creek Tower' }).click();
  await expect(heading(host)).toHaveText('Creek Tower');
  projectPath = new URL(host.url()).pathname;

  await appoint(host, CONSULTING);
  await appoint(host, BUILDER);
  await expect(host.getByText('Waiting for their administrator to sign in')).toHaveCount(BOTH);

  await test.step('a part already held is not offered again', async () => {
    await host.getByRole('button', { name: 'Appoint a company' }).click();
    await dialogOf(host)
      .getByLabel('Company', { exact: false })
      .first()
      .selectOption({ label: BUILDER });
    await expect(dialogOf(host)).toContainText('already holds every part');
    await dialogOf(host).getByRole('button', { name: 'Cancel' }).click();
  });
});

test('each company is invited, signs in and is activated', async ({ browser }) => {
  const host = pageOf(HOST);
  for (const [company, person, name] of [
    [CONSULTING, CONSULTANT, 'Yusuf Amin'],
    [BUILDER, CONTRACTOR, 'Lina Farouk'],
  ] as const) {
    await host.goto('/set-up/companies');
    await host.getByRole('link', { name: company }).click();
    await host.getByRole('button', { name: 'Invite an administrator' }).click();
    const link = await linkFor(host, name, `${person}@example.com`);
    await expect(host.getByRole('button', { name: 'Send again' })).toBeVisible();
    await accept(browser, person, link);
  }

  await host.goto(projectPath);
  const activate = host.getByRole('button', { name: 'Activate' });
  await expect(activate).toHaveCount(BOTH);
  await activate.first().click();
  await expect(activate).toHaveCount(1);
  await activate.click();
  await expect(activate).toHaveCount(0);
  await looksRight(host, 'project');
});

test("the contractor's administrator invites and seats an engineer", async ({ browser }) => {
  const contractor = pageOf(CONTRACTOR);
  await contractor.goto('/set-up/companies');
  await contractor.getByRole('link', { name: BUILDER }).click();
  await contractor.getByRole('button', { name: 'Invite a person' }).click();
  const link = await linkFor(contractor, 'Omar Haddad', `${ENGINEER}@example.com`);
  await accept(browser, ENGINEER, link);

  await contractor.goto(projectPath);
  await contractor.getByRole('link', { name: BUILDER }).click();
  await test.step('a list that does not load is said, and asked for again', async () => {
    await contractor.setViewportSize(PHONE);
    const members = /\/companies\/[^/]+\/members/;
    await contractor.route(members, (route) => route.abort());
    await contractor.reload();
    const add = contractor.getByRole('button', { name: 'Add a person' });
    const again = contractor.getByRole('button', { name: 'Try again' });
    await expect(again).toBeVisible({ timeout: 20_000 });
    await expect(add).toBeDisabled();
    await looksRight(contractor, 'members-failed');
    await contractor.setViewportSize(PHONE);
    await contractor.unroute(members);
    await again.click();
    await expect(add).toBeEnabled();
  });

  await contractor.getByRole('button', { name: 'Add a person' }).click();
  const dialog = dialogOf(contractor);
  await dialog
    .getByLabel('Person', { exact: false })
    .first()
    .selectOption({ label: 'Omar Haddad' });
  await dialog.getByRole('checkbox', { name: 'Site engineer' }).check();
  // Every discipline is in sight on a phone: the dialog is the only thing that scrolls.
  await dialog.getByRole('radio', { name: 'Only these disciplines' }).check();
  expect(
    await dialog.evaluate(
      (box) =>
        [...box.querySelectorAll('fieldset div')].filter(
          (one) =>
            one.scrollHeight > one.clientHeight && getComputedStyle(one).overflowY !== 'visible',
        ).length,
    ),
  ).toBe(0);
  await looksRight(contractor, 'seat-limits');
  for (const all of ['All disciplines', 'All places']) {
    const choice = dialog.getByRole('radio', { name: all });
    if (await choice.isVisible()) await choice.check();
  }
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(contractor.getByRole('row').filter({ hasText: 'Omar Haddad' })).toContainText(
    'Site engineer',
  );
  await looksRight(contractor, 'seats');
});

test('the administrator gives a colleague a company role, and it opens the records', async () => {
  const contractor = pageOf(CONTRACTOR);
  const engineer = pageOf(ENGINEER);
  const opensStaffRecords = () =>
    engineer.evaluate(async () => {
      const session = (await (await fetch('/api/auth/session')).json()) as {
        user: { companyPermissions: string[] };
      };
      return session.user.companyPermissions.includes('person_document:view');
    });
  expect(await opensStaffRecords()).toBe(false);
  await contractor.setViewportSize(PHONE);
  await contractor.goto('/set-up/companies');
  await contractor.getByRole('link', { name: BUILDER }).click();
  const row = contractor.getByRole('row').filter({ hasText: 'Omar Haddad' });
  await row.getByRole('button', { name: 'Company roles of Omar Haddad' }).click();
  const dialog = dialogOf(contractor);
  await dialog.getByRole('checkbox', { name: 'HR officer' }).check();
  await picture(contractor, 'company-roles-dialog-390');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText('HR officer');
  await looksRight(contractor, 'company-roles');
  expect(await opensStaffRecords()).toBe(true);
});

test('the project reads in Arabic with the company names in Arabic', async () => {
  const host = pageOf(HOST);
  await host.setViewportSize(DESK);
  await host.goto(projectPath);
  await switchToArabic(host);
  await expect(host.getByRole('link', { name: BUILDER_AR })).toBeVisible();
  await looksRight(host, 'project-ar');
  await host.getByRole('link', { name: BUILDER_AR }).click();
  await expect(heading(host)).toHaveText(BUILDER_AR);
  await looksRight(host, 'seats-ar');
});

test('who may not set up is refused, on the screens and by the server', async () => {
  const own = async (person: Person, path: string) => {
    const page = pageOf(person);
    await page.setViewportSize(DESK);
    await page.goto(path);
    await expect(heading(page)).toBeVisible();
    return page;
  };

  await test.step("the consultant's administrator sees their own company and nothing to add", async () => {
    const consultant = await own(CONSULTANT, '/set-up/companies');
    await expect(consultant.getByRole('link', { name: CONSULTING })).toBeVisible();
    await expect(consultant.getByRole('link', { name: BUILDER })).toHaveCount(0);
    await expect(consultant.getByRole('button', { name: 'Add a company' })).toHaveCount(0);
    await own(CONSULTANT, projectPath);
    await expect(consultant.getByRole('button', { name: 'Appoint a company' })).toHaveCount(0);
    await expect(consultant.getByText(BUILDER)).toHaveCount(0);
  });

  await test.step('an ordinary person has no set-up at all', async () => {
    const engineer = await own(ENGINEER, '/');
    await expect(engineer.getByRole('link', { name: 'Set-up' })).toHaveCount(0);
    await engineer.goto(projectPath);
    await expect(engineer.getByRole('button', { name: 'Appoint a company' })).toHaveCount(0);
    for (const path of ['/api/v1/companies', '/api/v1/project-register']) {
      const answer = await engineer.request.get(path);
      expect(REFUSED, path).toContain(answer.status());
    }
  });
});

test.afterAll(() => {
  expect(faults).toEqual([]);
});
