import { expect, test } from '@playwright/test';
import { PROJECT, seriousViolations, signIn, switchToArabic, update } from './support';

const FEED = [
  update(2, 'A step is waiting for you'),
  // A record whose screen this build does not have yet: it is told of, without a link.
  update(1, 'A permit is waiting for your company', {
    type: 'permit',
    typeLabel: 'Permit',
    reference: 'MT1-PTW-0001',
    title: 'Hot work on level 4',
    deepLink: `/projects/${PROJECT.projectId}/permit-register/1`,
  }),
];

test('the bell leads to the updates by keyboard, and a row can be marked read', async ({
  page,
}) => {
  const state = await signIn(page, { updates: FEED });
  await page.goto('/my-work');
  const bell = page.getByRole('link', { name: 'Updates, 2 unread' });

  await bell.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: 'Updates' })).toBeFocused();
  const rows = page.getByRole('list', { name: 'Updates' }).getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1).getByRole('link')).toHaveCount(0);
  // A read mark is an action, so it has the colour of one, not of the text around it.
  const colour = (element: Element) => getComputedStyle(element).color;
  expect(await rows.nth(1).getByRole('button').evaluate(colour)).toBe(
    await rows.nth(0).getByRole('link').evaluate(colour),
  );
  expect(await seriousViolations(page)).toEqual([]);

  await rows.nth(1).getByRole('button', { name: 'Mark as read' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('link', { name: 'Updates, 1 unread' })).toBeVisible();
  await expect(rows.nth(1).getByText('A permit is waiting for your company')).toBeFocused();
  // The server answers 204: that is success, and nothing may report a failure.
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  expect(state.changes.every((change) => change.csrf === '1')).toBe(true);
});

test('the updates read right to left in Arabic', async ({ page }) => {
  await signIn(page, { updates: FEED });
  await page.goto('/my-work');
  await expect(page.getByRole('list', { name: 'Updates' })).toBeVisible();
  await switchToArabic(page);

  await expect(page.getByRole('link', { name: 'المستجدات، اثنتان غير مقروءتين' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'المستجدات' })).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});
