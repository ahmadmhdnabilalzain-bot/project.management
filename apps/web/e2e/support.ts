import { expect, type Page } from '@playwright/test';

// The dev realm user from infra/docker/keycloak/import/pm-dev-realm.json.
// DEV-ONLY credentials for the throwaway local Keycloak; never valid anywhere else.
export const DEV_USERNAME = 'dev.user';
export const DEV_PASSWORD = 'dev-only-password';
export const DEV_DISPLAY_NAME = 'Dev User';

/** The web e2e run has no API: answer the module switches the shell waits for. */
export async function switchModulesOff(page: Page, disabled: readonly string[] = []) {
  await page.route('**/api/modules', (route) => route.fulfill({ json: { disabled } }));
}

export async function signIn(page: Page, disabled: readonly string[] = []): Promise<void> {
  await switchModulesOff(page, disabled);
  await page.goto('/');
  // An anonymous visit is redirected to the Keycloak login page.
  await expect(page).toHaveURL(/127\.0\.0\.1:8080\/realms\/pm-dev\//);
  await page.locator('#username').fill(DEV_USERNAME);
  await page.locator('#password').fill(DEV_PASSWORD);
  await page.locator('#kc-login').click();
  await expect(page).toHaveURL('http://127.0.0.1:5173/');
}
