import { expect, test, type Browser, type Page } from '@playwright/test';
import { pdf, picture, scannedPdf } from './acts.js';

// The automatic check of a staff paper on the real stack (M11-9): a signed-in person adds the paper
// and its scans on the screens, the worker reads them, and the screen shows the notes. The second
// company is refused by the real API. Company roles come from infra/story/paper-seed.sql.

const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';
const NOT_FOUND = 404;
const FORBIDDEN = 403;
const NUMBER = 'X7731905';
const WORKER = `Walk Worker ${String(Date.now() % 100000)}`;
const CONTRACTOR = '30000000-0000-4000-8000-000000000001';
const CONSULTANT = '30000000-0000-4000-8000-000000000002';

async function signIn(browser: Browser, person: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/my-work');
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

const seen = (line: string) => process.stdout.write(`seen: ${line}\n`);

async function addFile(page: Page, name: string, bytes: Buffer): Promise<void> {
  const dialog = page.getByRole('dialog');
  await dialog
    .locator('input[type="file"]')
    .setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await dialog.getByRole('button', { name: 'Add the file' }).click();
  await expect(dialog.getByRole('listitem').filter({ hasText: name })).toContainText('Ready', {
    timeout: 90_000,
  });
}

/** The note under the files, once the worker has finished with them. */
async function verdict(page: Page): Promise<string> {
  const note = page.getByRole('dialog').getByRole('status').last();
  await expect(note).not.toContainText('Comparing', { timeout: 120_000 });
  return (await note.innerText()).replace(/\s+/g, ' ');
}

test('a paper is compared with its scans, and only its company is told', async ({ browser }) => {
  const hr = await signIn(browser, 'story.manager');
  await hr.goto('/company/people');
  await hr.getByRole('button', { name: 'Add a person' }).click();
  const person = hr.getByRole('dialog');
  await person.getByRole('textbox', { name: /Name/ }).fill(WORKER);
  await person.getByRole('combobox', { name: 'Job' }).selectOption({ label: 'Site engineer' });
  await person.getByRole('combobox', { name: 'Emirate rules' }).selectOption({ label: 'Dubai' });
  await person.getByRole('combobox', { name: 'Residency' }).selectOption({ label: 'Expatriate' });
  await person.getByRole('button', { name: 'Save' }).click();
  await hr.getByRole('link', { name: WORKER }).click();
  await expect(hr.getByRole('heading', { level: 1, name: WORKER })).toBeVisible();
  const personUrl = new URL(hr.url()).pathname;

  await hr.getByRole('button', { name: 'Add a paper' }).click();
  const paper = hr.getByRole('dialog');
  await paper.getByRole('combobox', { name: /Type/ }).selectOption({ label: 'Passport' });
  await paper.getByRole('textbox', { name: /Number/ }).fill(NUMBER);
  await paper.getByLabel(/Issue date/).fill('2026-01-01');
  await paper.getByLabel(/Expiry date/).fill('2028-01-01');
  await paper.getByRole('button', { name: 'Save and submit' }).click();
  await hr.getByRole('button', { name: 'Files of Passport' }).click();

  // A PDF with text: the number and the issue date agree, the expiry date does not.
  const words = `Passport ${NUMBER} issued 01/01/2026 expires 01/01/2027`;
  await addFile(hr, 'front.pdf', await pdf(browser, words));
  const first = await verdict(hr);
  seen(`text file with a wrong expiry date -> ${first}`);
  expect(first).toContain('Expiry date');
  expect(first).not.toContain('Number');
  await picture(hr, 'paper-check-differs');

  // A picture of a page, as a scanner makes: only reading the picture finds the date.
  await addFile(hr, 'back.pdf', await scannedPdf(browser, ['Renewed passport', '01/01/2028']));
  const second = await verdict(hr);
  seen(`a scanned second page with the entered date -> ${second}`);
  expect(second).toContain('The files show what was entered');
  await hr.setViewportSize({ width: 390, height: 844 });
  await picture(hr, 'paper-check-390');

  // The scan that showed the date is taken out again: the note follows the files that are left.
  await hr.getByRole('button', { name: 'Remove back.pdf' }).click();
  await hr.getByRole('button', { name: 'Remove file' }).click();
  await expect(hr.getByRole('dialog').getByRole('listitem')).toHaveCount(1);
  await expect(hr.getByRole('dialog').getByRole('status').last()).toContainText('Expiry date', {
    timeout: 60_000,
  });
  seen(`the scan removed again -> ${await verdict(hr)}`);

  await hr.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
  await hr.getByRole('button', { name: 'Switch language to العربية' }).click();
  await hr.getByRole('button', { name: 'ملفات' }).click();
  seen(`in Arabic -> ${await verdict(hr)}`);
  await picture(hr, 'paper-check-390-ar');

  const list = await hr.request.get(
    `/api/v1/organisations/${CONTRACTOR}${personUrl.replace('/company', '')}/documents`,
  );
  expect(list.status(), await list.text()).toBe(200);
  const documents = (await list.json()) as { data: { id: string; state: string }[] };
  expect(documents.data.map((each) => each.state)).toEqual(['submitted']);
  const scans = `${personUrl.replace('/company', '')}/documents/${documents.data[0]?.id ?? ''}/scans`;

  // The consultant has the same role in its own company, and is told nothing.
  const consultant = await signIn(browser, 'story.engineer');
  const own = await consultant.request.get(`/api/v1/organisations/${CONSULTANT}${scans}`);
  const theirs = await consultant.request.get(`/api/v1/organisations/${CONTRACTOR}${scans}`);
  seen(`consultant asks under its own company -> ${String(own.status())}`);
  seen(`consultant asks under the contractor -> ${String(theirs.status())}`);
  expect(own.status()).toBe(NOT_FOUND);
  expect([FORBIDDEN, NOT_FOUND]).toContain(theirs.status());
});
