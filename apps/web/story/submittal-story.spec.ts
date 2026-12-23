import { expect, test, type Browser, type Page } from '@playwright/test';

// The first demo story: a consultant reviews what the contractor sent, signs the answer and sends
// it back; the contractor reads it and sends a new revision. Three people with real sign-ins, the
// real API, worker, identity provider and object store. The data is that of infra/story/seed.sql.

const REGISTER = '/projects/20000000-0000-4000-8000-000000000001/document-control/submittals';
const TITLE = 'Porcelain floor tile, main lobby';
const REASON = 'Add the slip resistance test report and resubmit.';
const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';
const SHOTS = process.env['SCREENSHOT_DIR'];
const STEP_WAITS = 'A step is waiting for you';
/** A signature accepts a sign-in this old at most (RULINGS §22); a little is added for clocks. */
const SIGN_IN_STALE_MS = 305_000;

type Person = 'story.controller' | 'story.manager' | 'story.engineer';

/**
 * Script errors and refused resources on anybody's pages, from sign-in to the end: a fault of the
 * product, not of the story.
 */
const faults: string[] = [];

/** The identity provider's own form. It already names the person when it asks them again. */
async function givePassword(page: Page, person: Person) {
  await expect(page.locator('#password')).toBeVisible();
  const name = page.locator('#username');
  if ((await name.count()) > 0 && (await name.isEditable())) await name.fill(person);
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
}

/** A browser of their own for each person, signed in at the register. */
async function signIn(browser: Browser, person: Person): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) {
      faults.push(`${person}: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => faults.push(`${person}: ${error.message}`));
  await page.goto(REGISTER);
  await givePassword(page, person);
  await expect(page.getByRole('heading', { level: 1, name: 'Submittals' })).toBeVisible();
  // One place in the menu is the current one.
  const menu = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(menu.getByRole('link', { name: 'Submittals' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(menu.getByRole('link', { name: 'Drawings' })).not.toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(faults).toEqual([]);
  return page;
}

async function picture(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** A one-page PDF with a line of text: synthetic, and made by the same browser that will read it. */
async function pdf(browser: Browser, words: string): Promise<Buffer> {
  const page = await browser.newPage();
  await page.setContent(`<h1>${words}</h1><p>Synthetic document of the story stack.</p>`);
  const bytes = await page.pdf({ format: 'A4' });
  await page.close();
  return bytes;
}

async function upload(page: Page, role: string, name: string, bytes: Buffer) {
  await page.getByRole('combobox', { name: 'What the file is' }).selectOption({ label: role });
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await page.getByRole('button', { name: 'Upload' }).click();
  // Scanned, and its review copy made.
  await expect(page.getByRole('listitem').filter({ hasText: name })).toContainText('Ready', {
    timeout: 60_000,
  });
}

/** Sends the draft. The review copy of each PDF is made by the worker, which takes a moment. */
async function submit(page: Page) {
  await expect(async () => {
    await page.getByRole('button', { name: 'Submit', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Submit' });
    await dialog.getByRole('button', { name: 'Submit' }).click();
    const refused = dialog.getByRole('alert');
    await expect(dialog.or(refused).first()).toBeVisible();
    try {
      await expect(dialog).toBeHidden({ timeout: 5_000 });
    } catch (error) {
      // Still being prepared: close, wait, ask again.
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      throw error;
    }
  }).toPass({ timeout: 90_000, intervals: [2_000, 5_000] });
}

async function openFromRegister(page: Page) {
  await page.goto(REGISTER);
  // What waits for the company is a list of cards, each named by its title.
  await page.getByRole('link', { name: TITLE }).click();
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
}

/**
 * The record a notice is about, reached as a person reaches it: the bell, then the newest unread
 * update on My work that says `said`. The notice is written by the worker, so it can take a moment.
 */
async function openFromBell(page: Page, said: string) {
  const notice = page
    .getByRole('region', { name: 'Updates' })
    .getByRole('listitem')
    .filter({ hasText: TITLE })
    .filter({ hasText: said })
    .filter({ has: page.getByText('Unread') })
    .first();
  await expect(async () => {
    await page.goto('/my-work');
    await page.getByRole('link', { name: /^Updates, .*unread/ }).click({ timeout: 3_000 });
    await expect(notice).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 60_000 });
  await expect(page.getByRole('heading', { level: 1, name: 'My work' })).toBeVisible();
  await notice.getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
}

/** The contractor's own check, which asks no signature. */
async function passTheCheck(page: Page) {
  await openFromRegister(page);
  await page.getByRole('radio', { name: 'A · Approved' }).check();
  await page.getByRole('button', { name: 'Record decision' }).click();
  await page
    .getByRole('dialog', { name: 'Record decision' })
    .getByRole('button', { name: 'Record decision' })
    .click();
  await expect(page.getByRole('status').filter({ hasText: 'Decision recorded' })).toBeVisible();
}

/**
 * The consultant's answer: chosen, read, marked and signed. With `signedInAt`, the story first
 * waits until that sign-in is too old to sign with, so that the product asks for it again.
 */
async function signTheAnswer(
  page: Page,
  code: RegExp,
  {
    file,
    reason,
    signedInAt,
  }: { readonly file: string; readonly reason?: string; readonly signedInAt?: number },
) {
  if (signedInAt !== undefined) {
    // Nothing on a screen says when a sign-in goes stale, so the story waits it out.
    await page.waitForTimeout(Math.max(0, signedInAt + SIGN_IN_STALE_MS - Date.now()));
    await page.reload();
  }
  await page.getByRole('radio', { name: code }).check();
  if (reason) await page.getByRole('textbox', { name: /^Reason/ }).fill(reason);
  await page.getByRole('button', { name: 'Review and sign' }).click();

  // The product asks for a new sign-in whenever the last one is too old to sign with: always the
  // first time here, and later only if the story took long enough.
  const again = page.getByRole('dialog', { name: 'Confirm it’s you' });
  const toSign = page.getByRole('dialog', { name: 'Sign your decision' });
  await expect(again.or(toSign)).toBeVisible();
  if (signedInAt !== undefined) await expect(again).toBeVisible();
  if (await again.isVisible()) {
    await expect(again).toContainText('What you entered for it is kept.');
    await again.getByRole('button', { name: 'Continue to sign-in' }).click();
    await givePassword(page, 'story.engineer');

    // Back on the same record, with nothing lost.
    await expect(page.getByText('Your decision is kept.')).toBeVisible();
    await expect(page.getByRole('radio', { name: code })).toBeChecked();
    if (reason) await expect(page.getByRole('textbox', { name: /^Reason/ })).toHaveValue(reason);
    await page.getByRole('button', { name: 'Review and sign' }).click();
  }

  const dialog = page.getByRole('dialog', { name: 'Sign your decision' });
  await expect(dialog).toContainText('Mariam Saleh');
  await expect(dialog).toContainText('Resident engineer');
  // What is signed is the file of this revision.
  await expect(dialog).toContainText(file);
  if (reason) await expect(dialog).toContainText(reason);
  await dialog.getByRole('textbox', { name: 'Your name' }).fill('Mariam Saleh');
  await picture(page, reason ? 'story-signing' : 'story-signing-approval');
  await dialog.getByRole('button', { name: 'Sign and record' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Decision recorded' })).toBeVisible();
}

const signatures = (page: Page) => page.getByRole('region', { name: 'Signatures' });

test('a consultant reviews, signs and returns, and the contractor sends a new revision', async ({
  browser,
}) => {
  test.setTimeout(SIGN_IN_STALE_MS + 4 * 60_000);
  expect(PASSWORD, 'Run the story with scripts/story/run.py.').not.toBe('');
  const first = {
    sheet: await pdf(browser, 'Data sheet, revision 1'),
    statement: await pdf(browser, 'Compliance statement, revision 1'),
  };
  const engineer = await test.step('the consultant signs in', () =>
    signIn(browser, 'story.engineer'));
  const engineerSignedInAt = Date.now();
  const controller = await test.step('the contractor signs in', () =>
    signIn(browser, 'story.controller'));

  await test.step('the contractor creates a material submittal and sends it', async () => {
    await controller.getByRole('button', { name: 'New submittal' }).click();
    const form = controller.getByRole('dialog', { name: 'New submittal' });
    await form.getByRole('textbox', { name: 'Title in English' }).fill(TITLE);
    await form.getByRole('combobox', { name: 'Discipline' }).selectOption({ index: 1 });
    await form.getByRole('textbox', { name: 'Specification section' }).fill('09 30 13');
    await form.getByRole('textbox', { name: 'Country of origin' }).fill('ES');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toBeHidden();
    await openFromRegisterAll(controller);
    await upload(controller, 'Data sheet', 'tile-data-sheet.pdf', first.sheet);
    await upload(controller, 'Compliance statement', 'tile-compliance.pdf', first.statement);
    await submit(controller);
    await expect(controller.getByText('In review').first()).toBeVisible();
  });

  await test.step('the contractor’s own check passes it', async () => {
    const manager = await signIn(browser, 'story.manager');
    await passTheCheck(manager);
    await manager.context().close();
  });

  await test.step('the consultant finds it on My work', async () => {
    await expect(async () => {
      await engineer.goto('/my-work');
      await expect(
        engineer.getByRole('region', { name: 'Waiting for you' }).getByText(`Review: ${TITLE}`),
      ).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 60_000 });
  });

  await test.step('the consultant is told, and reads the file', async () => {
    await openFromBell(engineer, STEP_WAITS);
    await expect(
      engineer.getByRole('img', { name: /tile-data-sheet|tile-compliance/ }),
    ).toBeVisible({ timeout: 60_000 });
  });

  await test.step('the consultant comments, decides and signs: returned', async () => {
    await signTheAnswer(engineer, /^C · Revise and resubmit/, {
      file: 'tile-data-sheet.pdf',
      reason: REASON,
      signedInAt: engineerSignedInAt,
    });
    await expect(signatures(engineer)).toContainText('Valid');
    await picture(engineer, 'story-signed');
  });

  await test.step('the contractor is told of the answer and opens what was returned', async () => {
    await openFromBell(controller, 'What you sent was returned to you');
    await expect(controller.getByText(REASON).first()).toBeVisible();
    await expect(signatures(controller)).toContainText('Mariam Saleh');
    await expect(signatures(controller)).toContainText('Gulf Design Consultants');
    await expect(signatures(controller)).toContainText('Valid');
    await expect(
      controller.getByRole('img', { name: /tile-data-sheet|tile-compliance/ }),
    ).toBeVisible({ timeout: 60_000 });
    await picture(controller, 'story-returned');
  });

  await test.step('the contractor opens the stamped file and finds the review sheet', async () => {
    // Both are made by the worker after the decision, which takes up to a minute.
    const stamped = controller.getByRole('button', { name: 'Open stamped document' });
    await expect(async () => {
      await controller.reload();
      await expect(stamped).toBeVisible({ timeout: 10_000 });
    }).toPass({ timeout: 120_000 });
    await expect(controller.getByRole('button', { name: 'Open review sheet' })).toBeVisible({
      timeout: 60_000,
    });
    await stamped.click();
    await expect(controller.getByRole('img', { name: /\.pdf/ })).toBeVisible({ timeout: 60_000 });
    // Drawn, not only asked for.
    await expect(controller.locator('main .animate-pulse')).toHaveCount(0, { timeout: 60_000 });
    await picture(controller, 'story-stamped');
  });

  await test.step('the contractor sends a new revision', async () => {
    await controller.getByRole('button', { name: 'Start new revision' }).click();
    await controller
      .getByRole('dialog', { name: 'Start new revision' })
      .getByRole('button', { name: 'Start new revision' })
      .click();
    await expect(controller.getByText('Revision 2').first()).toBeVisible();
    await upload(
      controller,
      'Data sheet',
      'tile-data-sheet-r2.pdf',
      await pdf(browser, 'Data sheet, revision 2'),
    );
    await upload(
      controller,
      'Compliance statement',
      'tile-compliance-r2.pdf',
      await pdf(browser, 'Compliance statement, revision 2'),
    );
    await submit(controller);
  });

  await test.step('the second revision is checked, approved and signed', async () => {
    const manager = await signIn(browser, 'story.manager');
    await passTheCheck(manager);
    await manager.context().close();
    await openFromBell(engineer, STEP_WAITS);
    await signTheAnswer(engineer, /^A · Approved$/, { file: 'tile-data-sheet-r2.pdf' });
    await openFromBell(controller, 'The review of what you sent is complete');
    await expect(controller.getByText('A · Approved').first()).toBeVisible();
    // Both answers stay on the record, each still holding.
    await expect(signatures(controller).getByText('Valid')).toHaveCount(2);
    await picture(controller, 'story-approved');
  });

  expect(faults).toEqual([]);
});

/** The contractor's company may have nothing waiting: the whole register, then the record. */
async function openFromRegisterAll(page: Page) {
  await page.goto(`${REGISTER}?view=all`);
  await page.getByRole('row').filter({ hasText: TITLE }).getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
}
