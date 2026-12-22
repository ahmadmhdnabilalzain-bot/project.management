import { expect, test } from '@playwright/test';
import { signIn } from './support';

test('a switched-off module has no page', async ({ page }) => {
  await signIn(page, ['quality']);
  await page.goto('/projects/demo/quality');

  await expect(
    page.getByRole('heading', { level: 1, name: 'Not part of this installation' }),
  ).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
});
