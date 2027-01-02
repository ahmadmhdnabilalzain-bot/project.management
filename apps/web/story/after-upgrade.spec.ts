import { expect, test, type Browser, type Page } from '@playwright/test';
import { openFromRegisterAll, pickParty, REGISTER } from './acts';

// Reads back what the first story left behind, after an upgrade or a restore of the installation
// (scripts/release/rehearse.py): the record, both signed answers and the stamped file, as the
// contractor and as the consultant, with real sign-ins. It writes nothing.

const PASSWORD = process.env['STORY_USER_PASSWORD'] ?? '';

async function signIn(browser: Browser, person: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(REGISTER);
  await pickParty(page, person === 'story.engineer' ? 'Consultant' : 'Main contractor');
  await expect(page.locator('#password')).toBeVisible();
  await page.locator('#username').fill(person);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#kc-login').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Submittals' })).toBeVisible();
  return page;
}

for (const person of ['story.controller', 'story.engineer']) {
  test(`${person} still reads the approved submittal and its files`, async ({ browser }) => {
    expect(PASSWORD, 'Run it with scripts/release/rehearse.py.').not.toBe('');
    const page = await signIn(browser, person);
    await openFromRegisterAll(page);

    await expect(page.getByText('Revision 2').first()).toBeVisible();
    await expect(page.getByText('A · Approved').first()).toBeVisible();
    await expect(page.getByRole('region', { name: 'Signatures' }).getByText('Valid')).toHaveCount(
      2,
    );
    // Exact: the answer to an earlier revision offers its own, named with that revision.
    await page.getByRole('button', { name: 'Open stamped document', exact: true }).click();
    await expect(page.getByRole('img', { name: /\.pdf/ })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('main .animate-pulse')).toHaveCount(0, { timeout: 60_000 });
    await page.context().close();
  });
}
