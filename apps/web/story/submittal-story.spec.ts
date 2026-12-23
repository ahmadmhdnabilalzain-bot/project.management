import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  openFromRegister,
  openFromRegisterAll,
  passTheCheck,
  pdf,
  picture,
  REASON,
  REGISTER,
  SIGN_IN_STALE_MS,
  signTheAnswer,
  submit,
  TITLE,
  upload,
} from './acts';

// The first demo story: a consultant reviews what the contractor sent, signs the answer and sends
// it back; the contractor reads it and sends a new revision. Three people with real sign-ins, the
// real API, worker, identity provider and object store. The data is that of infra/story/seed.sql.

const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';

type Person = 'story.controller' | 'story.manager' | 'story.engineer';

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
  const faults: string[] = [];
  // A refused resource or a broken script is a fault of the product, not of the story.
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) faults.push(message.text());
  });
  page.on('pageerror', (error) => faults.push(error.message));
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

/** How the consultant of this story signs. */
const ENGINEER = {
  signer: 'Mariam Saleh',
  confirm: (page: Page) => givePassword(page, 'story.engineer'),
};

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

  // GAP: the reviewer finds the submittal through a notice. The product writes the notice, but the
  // web has no screen that shows one, so the story goes by the register. The same holds for the
  // contractor learning of the return.
  await test.step('the consultant reads the file', async () => {
    await openFromRegister(engineer);
    await expect(
      engineer.getByRole('img', { name: /tile-data-sheet|tile-compliance/ }),
    ).toBeVisible({ timeout: 60_000 });
  });

  await test.step('the consultant comments, decides and signs: returned', async () => {
    await signTheAnswer(engineer, /^C · Revise and resubmit/, {
      ...ENGINEER,
      reason: REASON,
      signedInAt: engineerSignedInAt,
    });
    await expect(signatures(engineer)).toContainText('Valid');
    await picture(engineer, 'story-signed');
  });

  await test.step('the contractor sees the answer and opens what was returned', async () => {
    await openFromRegisterAll(controller);
    await expect(controller.getByText(REASON).first()).toBeVisible();
    await expect(signatures(controller)).toContainText('Mariam Saleh');
    await expect(signatures(controller)).toContainText('Gulf Design Consultants');
    await expect(signatures(controller)).toContainText('Valid');
    await expect(
      controller.getByRole('img', { name: /tile-data-sheet|tile-compliance/ }),
    ).toBeVisible({ timeout: 60_000 });
    await picture(controller, 'story-returned');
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
    await openFromRegister(engineer);
    await signTheAnswer(engineer, /^A · Approved$/, ENGINEER);
    await openFromRegisterAll(controller);
    await expect(controller.getByText('A · Approved').first()).toBeVisible();
    // Both answers stay on the record, each still holding.
    await expect(signatures(controller).getByText('Valid')).toHaveCount(2);
    await picture(controller, 'story-approved');
  });
});
