import { expect, test, type Browser, type Page } from '@playwright/test';
import { pickParty } from './acts';

// A request for information on the real stack: the contractor raises it, the consultant answers,
// and the contractor closes it. Real sign-ins, the real API and worker; the data is that of
// infra/story/seed.sql.

const REGISTER = '/projects/20000000-0000-4000-8000-000000000001/document-control/rfis';
const SUBJECT = 'Sleeve sizes through the podium slab';
const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';
const SHOTS = process.env['SCREENSHOT_DIR'];

async function signIn(browser: Browser, person: 'story.manager' | 'story.engineer'): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(REGISTER);
  await pickParty(page, person === 'story.engineer' ? 'Consultant' : 'Main contractor');
  await expect(page.locator('#password')).toBeVisible();
  await page.locator('#username').fill(person);
  const field = page.locator('#password');
  try {
    await field.fill(PASSWORD);
    await page.locator('#kc-login').click();
    await expect(field).toBeHidden();
  } catch {
    // The report of a failure prints what a call was given and what a field holds.
    await field.fill('').catch(() => undefined);
    throw new Error(`The identity provider did not sign ${person} in.`);
  }
  await expect(
    page.getByRole('heading', { level: 1, name: 'Requests for information' }),
  ).toBeVisible();
  return page;
}

const picture = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

/** What waits for the person, reached as they reach it. It is the worker's and takes a moment. */
async function openFromMyWork(page: Page, verb: RegExp) {
  await expect(async () => {
    await page.goto('/my-work');
    await page.getByRole('link', { name: verb }).click({ timeout: 3_000 });
  }).toPass({ timeout: 60_000 });
  await expect(page.getByRole('heading', { level: 1, name: SUBJECT })).toBeVisible();
}

test('a question is asked, answered and closed', async ({ browser }) => {
  const manager = await signIn(browser, 'story.manager');
  await manager.getByRole('button', { name: 'New request' }).click();
  const form = manager.getByRole('dialog', { name: 'New request' });
  await form.getByLabel(/^Subject/).fill(SUBJECT);
  await form.getByLabel(/^Question/).fill('Please confirm the sleeve sizes before casting.');
  await form.getByLabel(/^Asked of/).selectOption({ index: 1 });
  await form.getByLabel(/^Discipline/).selectOption({ label: 'Structure' });
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(manager.getByRole('heading', { level: 1, name: SUBJECT })).toBeVisible();

  await manager.getByRole('button', { name: 'Send', exact: true }).click();
  await manager
    .getByRole('dialog', { name: 'Send the request' })
    .getByRole('button', { name: 'Send', exact: true })
    .click();
  await expect(manager.getByText(/^With /)).toBeVisible();
  await picture(manager, 'story-rfi-sent');

  const engineer = await signIn(browser, 'story.engineer');
  await openFromMyWork(engineer, /Answer the question/);
  await engineer.getByRole('button', { name: 'Answer', exact: true }).click();
  const answer = engineer.getByRole('dialog', { name: 'Answer the request' });
  await answer.getByLabel(/^Your answer/).fill('Use 160 mm sleeves, 150 mm clear of any bar.');
  await answer.getByRole('button', { name: 'Send the answer' }).click();
  await expect(engineer.getByText('Use 160 mm sleeves')).toBeVisible();

  await openFromMyWork(manager, /Check the answer and close/);
  await expect(manager.getByText('Use 160 mm sleeves')).toBeVisible();
  await manager.getByRole('button', { name: 'Close', exact: true }).click();
  await manager
    .getByRole('dialog', { name: 'Close the request' })
    .getByRole('button', { name: 'Close the request' })
    .click();
  await expect(manager.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0);
  await picture(manager, 'story-rfi-closed');
});
