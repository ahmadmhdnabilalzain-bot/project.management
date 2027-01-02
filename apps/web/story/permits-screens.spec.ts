import { expect, type Page, test } from '@playwright/test';
import { ORIGIN, PROJECT, seats, seen } from './api-seats.js';

// Permits to work through the screens on the real stack: one hot works permit asked for, prepared,
// issued, taken over, stopped, restarted and closed, each party in its own signed-in browser. The
// people and the place are those of infra/story/permits-seed.sql.

const PARTIES = ['holder', 'issuer', 'adviser', 'reviewer', 'client', 'rival'] as const;
const walk = seats(PARTIES);
const { of } = walk;
const LIST = `${ORIGIN}/projects/${PROJECT}/permits`;
const SHOTS = process.env['SHOTS'] ?? 'test-results';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog');
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });

/** Today in the UAE, and a time some minutes from now there. */
function dubai(minutes: number): { day: string; time: string } {
  const at = new Date(Date.now() + minutes * 60_000 + 4 * 3_600_000).toISOString();
  return { day: at.slice(0, 10), time: at.slice(11, 16) };
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  await walk.signInAll(browser);
});

test('a_permit_walked_through_the_screens', async () => {
  const holder = of('holder');
  await holder.setViewportSize({ width: 390, height: 844 });
  await holder.goto(LIST);
  await button(holder, 'New permit').click();
  const form = dialog(holder);
  await form.getByLabel('Kind of work').selectOption('hot_works');
  await form.getByLabel('Place').selectOption({ index: 1 });
  await form.getByLabel('Work package').selectOption({ index: 1 });
  await form.getByLabel('The work').fill('Welding of the stair handrail.');
  const start = dubai(2);
  await form.getByLabel('Day').fill(start.day);
  await form.getByLabel('From').fill(start.time);
  await form.getByLabel('Until').fill('23:59');
  await shot(holder, '1-new-request-phone');
  await form.getByRole('button', { name: 'Save draft' }).click();
  await expect(holder.getByRole('heading', { level: 1 })).toContainText('PTW');
  const record = holder.url();
  const ref = (await holder.getByRole('heading', { level: 1 }).textContent())?.trim() ?? '';
  seen(`${ref} saved as a draft through the form, on a phone`);

  await holder.locator('input[type=file]').setInputFiles({
    name: 'method.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(`%PDF-1.4\n% Synthetic method statement ${ref}\n%%EOF\n`),
  });
  const use = holder.getByLabel('Use method.pdf as');
  await expect(use).toBeVisible({ timeout: 90_000 });
  await use.selectOption('rams');
  await expect(use).toHaveValue('rams');
  seen('file uploaded from the page, scanned, and marked as the method statement');
  await holder.getByLabel('Person').selectOption({ label: 'Imad Sultan' });
  await holder.getByLabel('Part in the work').selectOption('fire_watch');
  await button(holder, 'Add').click();
  await expect(holder.getByText('Imad Sultan · Fire watch')).toBeVisible();
  // A confirmation counts from the start of the window.
  await holder.waitForTimeout(125_000);
  await button(holder, 'Confirm the area is cleared').click();
  await button(holder, 'Send to be issued').click();
  await dialog(holder).getByRole('checkbox').check();
  await dialog(holder).getByRole('button', { name: 'Send to be issued' }).click();
  await expect(holder.getByText('Waiting to be issued').first()).toBeVisible();
  await expect(button(holder, 'Issue')).toHaveCount(0);
  await shot(holder, '2-sent-phone');
  seen('team listed, area confirmed, sent; the holder is offered no Issue button');

  for (const party of ['client', 'rival'] as const) {
    await of(party).goto(record);
  }
  await expect(of('client').getByRole('heading', { level: 1 })).toContainText(ref);
  await expect(button(of('client'), 'Issue')).toHaveCount(0);
  seen('client reads the sent permit and is offered no Issue button');
  await expect(of('rival').getByText(/Your company sees what its safety needs/)).toBeVisible();
  await expect(of('rival').getByText('Welding of the stair handrail.')).toHaveCount(0);
  await expect(of('rival').getByText('method.pdf')).toHaveCount(0);
  await shot(of('rival'), '3-other-contractor');
  seen('the other contractor sees kind, place, time and holder only');

  const issuer = of('issuer');
  await issuer.goto(record);
  await expect(button(issuer, 'Open method.pdf')).toBeVisible();
  await shot(issuer, '4-issuer');
  await button(issuer, 'Issue').click();
  await expect(issuer.getByText('Issued').first()).toBeVisible({ timeout: 30_000 });
  seen('the issuer can open the method statement and issues from the page');

  await holder.reload();
  await button(holder, 'Accept and start work').click();
  await expect(
    holder.getByText('Work may be done under this permit now.', { exact: true }),
  ).toBeVisible();
  await shot(holder, '5-active-phone');
  seen('the holder takes over; the page says work may be done');

  const adviser = of('adviser');
  await adviser.goto(record);
  await button(adviser, 'Stop work').click();
  await dialog(adviser).getByLabel('Why the work must stop').fill('Sparks near stored timber.');
  await dialog(adviser).getByRole('button', { name: 'Stop work' }).click();
  await expect(adviser.getByText('No work may be done under this permit now.')).toBeVisible();
  await expect(button(adviser, 'Lift the stop')).toHaveCount(0);
  await holder.reload();
  await expect(holder.getByText('Sparks near stored timber.')).toBeVisible();
  await expect(button(holder, 'Lift the stop')).toHaveCount(0);
  await shot(holder, '6-stopped-phone');
  seen('stopped by the consultant with the reason; neither the stopper nor the holder may lift it');

  const reviewer = of('reviewer');
  await reviewer.goto(record);
  await button(reviewer, 'Lift the stop').click();
  await expect(reviewer.getByText(/A check has not passed/)).toBeVisible();
  seen('the lift is refused while the area was confirmed only before the stop');

  await holder.reload();
  await button(holder, 'Confirm the area is cleared').click();
  await expect(holder.getByText('Area cleared for hot work')).toHaveCount(3);
  await reviewer.reload();
  await button(reviewer, 'Lift the stop').click();
  await expect(
    reviewer.getByText('Work may be done under this permit now.', { exact: true }),
  ).toBeVisible();
  seen('confirmed again, and the second adviser of the consultant lifts the stop');
  await shot(reviewer, '7-after-lift');

  await holder.reload();
  await button(holder, 'Close permit').click();
  await dialog(holder).getByLabel('How the place is handed back').fill('Swept; no hot metal left.');
  await dialog(holder).getByRole('checkbox').check();
  await dialog(holder).getByRole('button', { name: 'Close permit' }).click();
  await expect(holder.getByText('Closed', { exact: true }).first()).toBeVisible();
  await expect(holder.getByText('No work may be done under this permit now.')).toBeVisible();
  await shot(holder, '7b-closed-phone');
  seen('the holder closes it with how the place was handed back');

  await holder.reload();
  await holder
    .getByRole('link', { name: /Permits to work/ })
    .first()
    .click();
  await expect(holder.getByRole('link', { name: ref })).toBeVisible();
  await shot(holder, '8-register-phone');
  await of('client').evaluate(() => {
    localStorage.setItem('pm.language', 'ar');
  });
  await of('client').reload();
  await expect(of('client').getByRole('heading', { level: 1 })).toContainText(ref);
  await expect(of('client').getByText('أعمال ساخنة').first()).toBeVisible();
  await shot(of('client'), '9-arabic');
});
