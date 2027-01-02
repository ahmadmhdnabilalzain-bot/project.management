import { expect, test, type Page } from '@playwright/test';
import { HOME, MODEL, readyModel } from './model-data';
import { PROJECT, fakeServer, seriousViolations } from './support';

/**
 * A part of a page that travels apart and does not arrive, as when the signal drops: the page
 * stays, and the part says what is missing.
 */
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

/** The viewer and `three`, which only a model that is ready may fetch. */
const VIEWER = /\/model-view\b|\/three[._-]/;

const fetchedBy = (page: Page) => {
  const paths: string[] = [];
  page.on('request', (request) => paths.push(new URL(request.url()).pathname));
  return () => paths.filter((path) => VIEWER.test(path));
};

test('no other page fetches the 3D viewer, and a ready model does', async ({ page }) => {
  await readyModel(page);
  const viewer = fetchedBy(page);

  await page.goto(HOME);
  await expect(page.getByRole('heading', { level: 1, name: PROJECT.name })).toBeVisible();
  await page.goto(`${HOME}/document-control`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(viewer()).toEqual([]);

  await page.goto(MODEL);

  await expect.poll(viewer).not.toEqual([]);
});

test('the page of a model stays when the viewer cannot be fetched', async ({ page }) => {
  await readyModel(page);
  await page.route(
    (url) => VIEWER.test(url.pathname),
    (route) => route.abort('failed'),
  );

  await page.goto(MODEL);

  await expect(page.getByRole('alert')).toContainText('Part of the model did not load.');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to the drawing' })).toBeVisible();
});
