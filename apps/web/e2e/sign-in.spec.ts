import { expect, test } from '@playwright/test';

import { DEV_DISPLAY_NAME, fakeServer, signIn } from './support';

test('signs in and returns to the page asked for, then signs out', async ({ page }) => {
  const server = await fakeServer(page);
  await page.goto('/status');

  await expect(page).toHaveURL('http://127.0.0.1:5173/status');
  await expect(
    page.getByRole('button', { name: new RegExp(`Account menu for ${DEV_DISPLAY_NAME}`) }),
  ).toBeVisible();

  // No token is ever held by the page: nothing token-shaped is in web storage.
  const stored = await page.evaluate(
    () =>
      JSON.stringify(Object.entries(localStorage)) + JSON.stringify(Object.entries(sessionStorage)),
  );
  expect(stored).not.toMatch(/access_token|refresh_token|id_token|eyJ/);

  await page.getByRole('button', { name: /Account menu/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();

  await expect(page).toHaveURL('http://127.0.0.1:5173/signed-out');
  await expect(page.getByRole('heading', { level: 1, name: 'You are signed out' })).toBeVisible();
  expect(server.signedIn).toBe(false);
  expect(server.changes).toEqual([{ path: '/auth/logout', csrf: '1' }]);

  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(`Welcome, ${DEV_DISPLAY_NAME}`)).toBeVisible();
});

test('a person of two companies chooses one, then picks a project', async ({ page }) => {
  const server = await fakeServer(page, {
    signedIn: true,
    organisationId: null,
    companies: [
      { organisationId: '0190c7a1-0000-7000-8000-00000000000a', name: 'Gulf Build' },
      { organisationId: '0190c7a1-0000-7000-8000-00000000000b', name: 'Harbour Consult' },
    ],
  });
  await page.goto('/');

  await page.getByRole('button', { name: 'Harbour Consult' }).click();
  await page.getByRole('button', { name: 'Switch project' }).click();
  await page.getByRole('button', { name: 'Marina Tower' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Marina Tower' })).toBeVisible();
  await page.getByRole('link', { name: 'Document control' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Document control' })).toBeVisible();
  expect(server.changes).toEqual([{ path: '/auth/organisation', csrf: '1' }]);
});

test('switches to Arabic and keeps it after a reload', async ({ page }) => {
  await signIn(page, { signedIn: true });
  await page.getByRole('button', { name: /Switch language to/ }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1, name: 'أعمالي' })).toBeVisible();
});
