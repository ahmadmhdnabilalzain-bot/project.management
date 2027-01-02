import { expect, type Browser, type Page } from '@playwright/test';

// What the people of the stories do on the screens of the product, shared by the stories.

/**
 * The project and the sign-in names of the story stack's seed. Another installation names its own
 * (the tester of `main`, docs/testing/proof-of-main.md).
 */
export const PROJECT = process.env['STORY_PROJECT_ID'] ?? '20000000-0000-4000-8000-000000000001';
export const PEOPLE = {
  controller: process.env['STORY_CONTROLLER'] ?? 'story.controller',
  manager: process.env['STORY_MANAGER'] ?? 'story.manager',
  engineer: process.env['STORY_ENGINEER'] ?? 'story.engineer',
};
export const REGISTER = `/projects/${PROJECT}/document-control/submittals`;
export const TITLE = 'Porcelain floor tile, main lobby';
export const REASON = 'Add the slip resistance test report and resubmit.';
const SHOTS = process.env['SCREENSHOT_DIR'];
/** A signature accepts a sign-in this old at most (RULINGS §22); a little is added for clocks. */
export const SIGN_IN_STALE_MS = 305_000;

export async function picture(page: Page, name: string) {
  if (!SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

export type Party = 'Client' | 'Consultant' | 'Main contractor';

/** The product's own sign-in page: the party first, then the identity provider's form (L-061). */
export async function pickParty(page: Page, party: Party) {
  await page.getByRole('button', { name: party, exact: true }).click();
}

/** A one-page PDF with a line of text: synthetic, and made by the same browser that will read it. */
export async function pdf(browser: Browser, words: string): Promise<Buffer> {
  const page = await browser.newPage();
  await page.setContent(`<h1>${words}</h1><p>Synthetic document of the story stack.</p>`);
  const bytes = await page.pdf({ format: 'A4' });
  await page.close();
  return bytes;
}

/** A PDF whose page is a picture of the words, as a scanner makes: it holds no text. */
export async function scannedPdf(browser: Browser, words: readonly string[]): Promise<Buffer> {
  const page = await browser.newPage({ viewport: { width: 794, height: 1123 } });
  await page.setContent(
    `<body style="font:32px sans-serif">${words.map((line) => `<p dir="auto">${line}</p>`).join('')}</body>`,
  );
  const picture = (await page.screenshot()).toString('base64');
  await page.setContent(
    `<body style="margin:0"><img style="width:100%" src="data:image/png;base64,${picture}"></body>`,
  );
  const bytes = await page.pdf({ format: 'A4' });
  await page.close();
  return bytes;
}

export async function upload(
  page: Page,
  role: string,
  name: string,
  bytes: Buffer,
  mimeType = 'application/pdf',
) {
  await page.getByRole('combobox', { name: 'What the file is' }).selectOption({ label: role });
  await page.locator('input[type="file"]').setInputFiles({ name, mimeType, buffer: bytes });
  await page.getByRole('button', { name: 'Upload' }).click();
  // Scanned, and its copy for review made.
  await expect(page.getByRole('listitem').filter({ hasText: name })).toContainText('Ready', {
    timeout: 60_000,
  });
}

/** Sends the draft. The review copy of each PDF is made by the worker, which takes a moment. */
export async function submit(page: Page) {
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

export async function openFromRegister(page: Page, title = TITLE) {
  await page.goto(REGISTER);
  // What waits for the company is a list of cards, each named by its title.
  await page.getByRole('link', { name: title }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

/** The contractor's own check, which asks no signature. */
export async function passTheCheck(page: Page, title = TITLE) {
  await openFromRegister(page, title);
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
export async function signTheAnswer(
  page: Page,
  code: RegExp,
  {
    file = 'data-sheet',
    reason,
    signedInAt,
    signer,
    confirm,
  }: {
    /** The file the dialog must name: what is signed is the file of this revision. */
    readonly file?: string;
    readonly reason?: string;
    readonly signedInAt?: number;
    /** Who the dialog names, and whose name is written as their mark. */
    readonly signer: string;
    /** What the identity provider's page asks when the person has to sign in again. */
    readonly confirm: (page: Page) => Promise<void>;
  },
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
    await confirm(page);

    // Back on the same record, with nothing lost.
    await expect(page.getByText('Your decision is kept.')).toBeVisible();
    await expect(page.getByRole('radio', { name: code })).toBeChecked();
    if (reason) await expect(page.getByRole('textbox', { name: /^Reason/ })).toHaveValue(reason);
    await page.getByRole('button', { name: 'Review and sign' }).click();
  }

  const dialog = page.getByRole('dialog', { name: 'Sign your decision' });
  await expect(dialog).toContainText(signer);
  await expect(dialog).toContainText('Resident engineer');
  await expect(dialog).toContainText(file);
  if (reason) await expect(dialog).toContainText(reason);
  await dialog.getByRole('textbox', { name: 'Your name' }).fill(signer);
  await picture(page, reason ? 'story-signing' : 'story-signing-approval');
  await dialog.getByRole('button', { name: 'Sign and record' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Decision recorded' })).toBeVisible();
}

/** The contractor's company may have nothing waiting: the whole register, then the record. */
export async function openFromRegisterAll(page: Page, title = TITLE) {
  await page.goto(`${REGISTER}?view=all`);
  await page.getByRole('row').filter({ hasText: title }).getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}
