import { expect, test, type Page } from '@playwright/test';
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

// The demo as whoever is shown it meets it (L-080): the private link, a card per person, and no
// user name or password typed anywhere. Real edges, identity provider, API and worker; the realm,
// theme and seed are those of the hosted demo.

const KEY = process.env['DEMO_ACCESS_KEY'] ?? '';

type Card = 'contractor' | 'manager' | 'consultant' | 'client';

const cards = (page: Page) => page.getByRole('heading', { name: 'Who would you like to be?' });

/** One click, and the product opens. */
async function choose(page: Page, who: Card) {
  await expect(cards(page)).toBeVisible();
  // Nothing on this page asks to be typed.
  await expect(page.locator('input:visible')).toHaveCount(0);
  await page.locator(`button[data-person=${who}]`).click();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
}

/** One click, from whatever page, leads straight back to the cards. */
async function changeSides(page: Page) {
  await page.getByRole('button', { name: 'Switch person' }).click();
  await expect(cards(page)).toBeVisible();
}

/** "Confirm it's you": the person who is signed in, and one button. */
async function confirm(page: Page) {
  await expect(page.getByRole('heading', { name: 'Confirm it’s you' })).toBeVisible();
  await expect(page.locator('[data-person]')).toHaveCount(1);
  await expect(page.locator('input:visible')).toHaveCount(0);
  await picture(page, 'demo-confirm');
  await page.getByRole('button', { name: 'Continue as Anouk Farouk' }).click();
}

test('the link, a person, the other side, and a signature, with nothing typed to sign in', async ({
  page,
}) => {
  test.setTimeout(SIGN_IN_STALE_MS + 5 * 60_000);
  expect(KEY, 'Run this with scripts/story/run.py demo-test.').not.toBe('');
  const visited: string[] = [];
  page.on('framenavigated', (frame) => visited.push(new URL(frame.url()).pathname));

  await test.step('without the link there is nothing', async () => {
    expect((await page.goto(REGISTER))?.status()).toBe(404);
    expect((await page.goto('/?key=not-the-key'))?.status()).toBe(404);
  });

  await test.step('the link opens the cards, and the key leaves the address', async () => {
    await page.goto(`/?key=${KEY}`);
    await expect(cards(page)).toBeVisible();
    expect(page.url()).not.toContain(KEY);
    await picture(page, 'demo-cards');
  });

  await test.step('the contractor sends a material submittal', async () => {
    await choose(page, 'contractor');
    await page.goto(REGISTER);
    await page.getByRole('button', { name: 'New submittal' }).click();
    const form = page.getByRole('dialog', { name: 'New submittal' });
    await form.getByRole('textbox', { name: 'Title in English' }).fill(TITLE);
    await form.getByRole('combobox', { name: 'Discipline' }).selectOption({ index: 1 });
    await form.getByRole('textbox', { name: 'Specification section' }).fill('09 30 13');
    await form.getByRole('textbox', { name: 'Country of origin' }).fill('ES');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toBeHidden();
    await openFromRegisterAll(page);
    const browser = page.context().browser();
    if (!browser) throw new Error('No browser.');
    await upload(page, 'Data sheet', 'tile-data-sheet.pdf', await pdf(browser, 'Data sheet'));
    await upload(
      page,
      'Compliance statement',
      'tile-compliance.pdf',
      await pdf(browser, 'Compliance statement'),
    );
    await submit(page);
    await changeSides(page);
  });

  await test.step('the contractor’s own check passes it', async () => {
    await choose(page, 'manager');
    await passTheCheck(page);
    await changeSides(page);
  });

  await test.step('the consultant confirms who they are, and signs', async () => {
    await choose(page, 'consultant');
    const signedInAt = Date.now();
    await openFromRegister(page);
    await signTheAnswer(page, /^C · Revise and resubmit/, {
      reason: REASON,
      signedInAt,
      signer: 'Anouk Farouk',
      confirm,
    });
    // The account menu's "Sign out" leads to the cards too, not to a second page.
    await page.getByRole('button', { name: 'Anouk Farouk' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(cards(page)).toBeVisible();
  });

  await test.step('the developer enters, on the start page of their own', async () => {
    // The developer is given no submittal of a contractor, so none is looked for here.
    await choose(page, 'client');
    expect(new URL(page.url()).pathname).toBe('/projects/20000000-0000-4000-8000-000000000001');
    await expect(page.getByRole('button', { name: 'Switch project' })).toContainText(
      'Larkspur Heights Tower',
    );
    // The page is filled: a picture of its placeholders would prove nothing.
    await expect(page.getByText('Stage: Construction')).toBeVisible();
    await expect(page.locator('main .animate-pulse')).toHaveCount(0);
    await picture(page, 'demo-developer');
  });

  // The sign-in host was told the key on the way, by the redirect of the web edge.
  expect(visited).toContain('/realms/pm-demo/protocol/openid-connect/auth');
});
