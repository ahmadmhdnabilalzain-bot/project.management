import { expect, test, type Browser, type Page } from '@playwright/test';
import { outsideTheViewport, seriousViolations, switchToArabic } from '../e2e/support';
import { picture } from './acts';
import { addCompany, appoint, dialogOf, linkFor } from './set-up-screens';
import {
  BUILDER,
  check,
  CONSULTING,
  countOf,
  csvFile,
  NUMBERED_WORKBOOK,
  TEXT_WORKBOOK,
  HEADER as HEADER_LINE,
  importByKeyboard,
  WORKS,
  WRONG,
} from './set-up-files';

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
/** A second person of the host, who may be given what opens money. */
const REPRESENTATIVE = 'contracts.second';
type Person =
  typeof HOST | typeof CONSULTANT | typeof CONTRACTOR | typeof ENGINEER | typeof REPRESENTATIVE;

const HOST_COMPANY = 'Creek Developments';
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

/** The page as a person on a phone and on a desk sees it, with nothing cut off or unreadable. */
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
  await contractor.getByRole('button', { name: 'Add a person' }).click();
  const dialog = dialogOf(contractor);
  await dialog
    .getByLabel('Person', { exact: false })
    .first()
    .selectOption({ label: 'Omar Haddad' });
  await dialog.getByRole('checkbox', { name: 'Site engineer' }).check();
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

test("the host imports the project's work packages and places from files", async () => {
  const host = pageOf(HOST);
  await host.setViewportSize(DESK);
  await host.goto(projectPath);
  await host.getByRole('link', { name: 'Import work packages and places' }).click();
  await expect(heading(host)).toHaveText('Work packages and places');

  await test.step('the downloaded template is read, and its example rows stay out', async () => {
    const [download] = await Promise.all([
      host.waitForEvent('download'),
      host.getByRole('link', { name: 'Download the template' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('work-packages-and-places.xlsx');
    await check(host, await download.path());
    await expect(host.getByText('5 example rows of the template are not imported.')).toBeVisible();
    await expect(host.getByText('The file changes nothing')).toBeVisible();
  });

  await test.step('a wrong file is explained row by row and imports nothing', async () => {
    await check(host, csvFile('wrong.csv', WRONG));
    const faults = host.getByRole('row');
    await expect(faults.filter({ hasText: 'No company of this name' })).toContainText('2');
    await expect(faults.filter({ hasText: 'Only a contractor carries out' })).toContainText('3');
    await expect(host.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0);
    await looksRight(host, 'import-faults');
  });

  await test.step('work packages go to the appointed contractor, once', async () => {
    await check(host, csvFile('works.csv', WORKS));
    await expect(countOf(host, 'New entries')).toHaveText('3');
    await looksRight(host, 'import-preview');
    await host.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(host.getByRole('status')).toHaveText(
      /^Imported: 3 new, 0 renamed, \d+ work packages given a company\.$/,
    );
    await check(host, csvFile('works.csv', WORKS));
    await expect(host.getByText('The file changes nothing')).toBeVisible();
  });

  await test.step('a code a spreadsheet turned into a number is refused', async () => {
    await check(host, NUMBERED_WORKBOOK);
    const fault = host.getByRole('row').filter({ hasText: 'Format the column as text' });
    await expect(fault).toContainText('code');
    await expect(host.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0);
  });

  await test.step('codes kept as text are shown as they will be stored', async () => {
    await check(host, TEXT_WORKBOOK);
    await expect(host.getByRole('cell', { name: '001/1.10', exact: true })).toBeVisible();
    await looksRight(host, 'import-codes');
    await host.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(host.getByRole('status')).toHaveText(
      'Imported: 2 new, 0 renamed, 0 work packages given a company.',
    );
  });

  await test.step('the keyboard alone does all of it, narrow and wide', async () => {
    for (const [at, width] of [PHONE_WIDTH, DESK_WIDTH].entries()) {
      await host.setViewportSize({ width, height: HEIGHT });
      const code = `KEY${String(at)}`;
      await importByKeyboard(
        host,
        csvFile(`${code}.csv`, [HEADER_LINE, `${code},,Plot,,plot,`].join('\r\n')),
      );
    }
  });
});

test('the stage is moved by the representative, once, after a question', async ({ browser }) => {
  const host = pageOf(HOST);
  await host.setViewportSize(DESK);
  await host.goto(projectPath);
  const section = host.getByRole('region', { name: 'Project stage' });

  await test.step('an administrator without a seat on the project is told who sees it', async () => {
    await expect(section).toContainText('people seated on this project');
    await expect(section.getByRole('button')).toHaveCount(0);
  });

  let representative: Page;
  await test.step('they give the role to a second person of theirs, who signs in', async () => {
    await host.goto('/set-up/companies');
    await host.getByRole('link', { name: HOST_COMPANY }).click();
    await host.getByRole('button', { name: 'Invite a person' }).click();
    const link = await linkFor(host, 'Rana Saleh', `${REPRESENTATIVE}@example.com`);
    representative = await accept(browser, REPRESENTATIVE, link);

    await host.goto(projectPath);
    await host.getByRole('link', { name: HOST_COMPANY }).click();
    await host.getByRole('button', { name: 'Add a person' }).click();
    const dialog = dialogOf(host);
    await dialog
      .getByLabel('Person', { exact: false })
      .first()
      .selectOption({ label: 'Rana Saleh' });
    await dialog
      .getByRole('checkbox', { name: "Employer's representative on tenders", exact: true })
      .check();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
  });

  await test.step('the move asks for a stage and a reason, then cannot be repeated', async () => {
    const theirs = representative.getByRole('region', { name: 'Project stage' });
    await representative.setViewportSize(DESK);
    await representative.goto('/');
    await expect(theirs).toContainText('Stage 2 of 6');
    await theirs.getByRole('button', { name: 'Move the stage' }).click();
    await expect(dialogOf(representative)).toContainText('only once');
    await dialogOf(representative).getByLabel('Move to').selectOption({ label: 'Construction' });
    await dialogOf(representative).getByLabel('Why the project').fill('The works are on site.');
    await looksRight(representative, 'stage-move');
    await dialogOf(representative).getByRole('button', { name: 'Move', exact: true }).click();
    await expect(dialogOf(representative)).toBeHidden();
    // Nothing is left to move: the card goes, and the page's own line says the stage.
    await expect(theirs).toHaveCount(0);
    await expect(representative.getByText('Stage: Construction')).toBeVisible();
    await looksRight(representative, 'stage-moved');
    await switchToArabic(representative);
    await expect(representative.getByText('المرحلة: التنفيذ')).toBeVisible();
    await looksRight(representative, 'stage-ar');
  });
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
  await host.goto(`${projectPath}/structure`);
  await expect(heading(host)).toBeVisible();
  await looksRight(host, 'import-ar');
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

  await test.step('the contractor cannot move the stage by a request', async () => {
    const contractor = await own(CONTRACTOR, projectPath);
    const projectId = projectPath.split('/').at(-1) ?? '';
    const status = await contractor.evaluate(async (id) => {
      const answer = await fetch(`/api/v1/projects/${id}/stage/open`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PM-CSRF': '1',
          'Idempotency-Key': `"${crypto.randomUUID()}"`,
        },
        body: JSON.stringify({
          stage: 'handover',
          reason: 'Not mine to say.',
          evidence: { kind: 'project', id },
        }),
      });
      return answer.status;
    }, projectId);
    expect([403, 404]).toContain(status);
  });

  await test.step('the contractor cannot import, on the screen or by a request', async () => {
    const contractor = await own(CONTRACTOR, projectPath);
    await expect(
      contractor.getByRole('link', { name: 'Import work packages and places' }),
    ).toHaveCount(0);
    await own(CONTRACTOR, `${projectPath}/structure`);
    await expect(contractor.getByText('There is no such project')).toBeVisible();
    await expect(contractor.getByLabel('Choose a CSV or Excel file')).toHaveCount(0);
    const projectId = projectPath.split('/').at(-1) ?? '';
    // From the contractor's own signed-in page, with the header the product sends on a change.
    const status = await contractor.evaluate(
      async ([path, content]) => {
        const answer = await fetch(path ?? '', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-PM-CSRF': '1' },
          body: JSON.stringify({ content }),
        });
        return answer.status;
      },
      [
        `/api/v1/project-register/${projectId}/structure-imports/preview`,
        Buffer.from(WORKS, 'utf8').toString('base64'),
      ],
    );
    expect(REFUSED).toContain(status);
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
