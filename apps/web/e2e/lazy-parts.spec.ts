import { expect, test } from '@playwright/test';
import { PROJECT, fakeServer, seriousViolations } from './support';

/**
 * A part of a page that travels apart and does not arrive, as when the signal drops: the page
 * stays, and the part says what is missing.
 */
const HOME = `/projects/${PROJECT.projectId}`;

test('a project page stays when its figures cannot be fetched', async ({ page }) => {
  await fakeServer(page, { signedIn: true });
  await page.route('**/features/overview/overview.lazy*', (route) => route.abort('failed'));

  await page.goto(HOME);

  await expect(page.getByRole('heading', { level: 1, name: PROJECT.name })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'could not be loaded' })).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

test('the page stays when the list of projects cannot be fetched', async ({ page }) => {
  await fakeServer(page, { signedIn: true });
  await page.route('**/shell/project-switcher-panel*', (route) => route.abort('failed'));
  await page.goto(HOME);
  await expect(page.getByRole('heading', { level: 1, name: PROJECT.name })).toBeVisible();

  await page.getByRole('button', { name: 'Switch project' }).click();

  await expect(page.getByText('The list could not be loaded.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: PROJECT.name })).toBeVisible();
});
