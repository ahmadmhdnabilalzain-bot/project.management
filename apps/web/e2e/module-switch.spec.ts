import { expect, test } from '@playwright/test';
import { fakeServer, PROJECT } from './support';

test('a switched-off module has no page and no menu entry', async ({ page }) => {
  await fakeServer(page, { signedIn: true, disabled: ['quality'] });
  await page.goto(`/projects/${PROJECT.projectId}/quality`);

  await expect(
    page.getByRole('heading', { level: 1, name: 'Not part of this installation' }),
  ).toBeVisible();
  const menu = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(menu.getByRole('link', { name: 'Document control' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Quality' })).toHaveCount(0);
});
