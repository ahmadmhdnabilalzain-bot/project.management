import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { InboxIcon } from '../components/ui';
import { createI18n } from '../i18n';
import { DisabledModulesProvider } from './module-switches';
import { createNavRegistry, NavRegistryProvider, type NavEntry } from './nav-registry';
import { PermissionsProvider } from './permissions';
import { SideNav } from './side-nav';

const projectEntry: NavEntry = {
  moduleId: 'health',
  id: 'rfis',
  labelKey: 'nav.home',
  icon: InboxIcon,
  to: '/projects/$projectId/rfis',
  scope: 'project',
  descriptionKey: 'section.quality',
  order: 100,
};
const appEntry: NavEntry = {
  moduleId: 'health',
  id: 'status',
  labelKey: 'nav.status',
  icon: InboxIcon,
  to: '/status',
  scope: 'app',
  order: 200,
};

async function renderAt(path: string, entries: readonly NavEntry[], can = () => true) {
  const i18n = await createI18n({
    storage: window.localStorage,
    browserLanguages: ['en'],
    root: document.documentElement,
  });
  const rootRoute = createRootRoute({
    component: () => (
      <PermissionsProvider can={can}>
        <DisabledModulesProvider disabled={[]}>
          <NavRegistryProvider registry={createNavRegistry(entries)}>
            <SideNav />
            <Outlet />
          </NavRegistryProvider>
        </DisabledModulesProvider>
      </PermissionsProvider>
    ),
  });
  const home = createRoute({ getParentRoute: () => rootRoute, path: '/' });
  const status = createRoute({ getParentRoute: () => rootRoute, path: '/status' });
  const group = createRoute({ getParentRoute: () => rootRoute, path: '/projects/$projectId' });
  const rfis = createRoute({ getParentRoute: () => group, path: 'rfis' });
  const drafts = createRoute({ getParentRoute: () => group, path: 'rfis/drafts' });
  const one = createRoute({ getParentRoute: () => group, path: 'rfis/items/$itemId' });
  const router = createRouter({
    routeTree: rootRoute.addChildren([home, status, group.addChildren([rfis, drafts, one])]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  return render(
    <I18nextProvider i18n={i18n}>
      <RouterProvider router={router} />
    </I18nextProvider>,
  );
}

const hrefs = (): string[] =>
  screen.getAllByRole('link').map((link) => link.getAttribute('href') ?? '');

describe('side navigation, project entries', () => {
  it('hides_a_project_entry_when_no_project_is_selected', async () => {
    await renderAt('/', [projectEntry, appEntry]);
    expect(hrefs()).toEqual(['/status']);
  });

  it('links_a_project_entry_to_the_current_project_and_never_shows_a_literal_param', async () => {
    await renderAt('/projects/p-1/rfis', [projectEntry, appEntry]);
    expect(hrefs()).toEqual(['/projects/p-1/rfis', '/status']);
    for (const href of hrefs()) expect(href).not.toContain('$projectId');
  });

  it('encodes_the_project_id_in_the_link', async () => {
    await renderAt('/projects/a%20b/rfis', [projectEntry]);
    expect(hrefs()).toEqual(['/projects/a%20b/rfis']);
  });

  it('keeps_the_permission_rule_for_a_project_entry', async () => {
    await renderAt(
      '/projects/p-1/rfis',
      [{ ...projectEntry, requiredPermission: 'x:y' }],
      () => false,
    );
    expect(screen.queryAllByRole('link')).toEqual([]);
  });
});

// One module's address can sit inside another's: only the closest one is the current page.
describe('side navigation, entries whose addresses nest', () => {
  const draftsEntry: NavEntry = {
    ...projectEntry,
    id: 'drafts',
    to: '/projects/$projectId/rfis/drafts',
    order: 101,
  };
  const current = (): string[] =>
    screen
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page')
      .map((link) => link.getAttribute('href') ?? '');

  it('marks_only_the_inner_entry_on_its_own_page', async () => {
    await renderAt('/projects/p-1/rfis/drafts', [projectEntry, draftsEntry]);
    expect(current()).toEqual(['/projects/p-1/rfis/drafts']);
  });

  it('keeps_the_outer_entry_on_a_page_of_its_own', async () => {
    await renderAt('/projects/p-1/rfis/items/7', [projectEntry, draftsEntry]);
    expect(current()).toEqual(['/projects/p-1/rfis']);
  });
});
