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
import { createNavRegistry, NavRegistryProvider, type NavEntry } from './nav-registry';
import { PermissionsProvider } from './permissions';
import { SideNav } from './side-nav';

const projectEntry: NavEntry = {
  id: 'rfis',
  labelKey: 'nav.documentControl',
  icon: InboxIcon,
  to: '/projects/$projectId/rfis',
  scope: 'project',
  order: 100,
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
        <NavRegistryProvider registry={createNavRegistry(entries)}>
          <SideNav />
          <Outlet />
        </NavRegistryProvider>
      </PermissionsProvider>
    ),
  });
  const home = createRoute({ getParentRoute: () => rootRoute, path: '/' });
  const group = createRoute({ getParentRoute: () => rootRoute, path: '/projects/$projectId' });
  const rfis = createRoute({ getParentRoute: () => group, path: 'rfis' });
  const router = createRouter({
    routeTree: rootRoute.addChildren([home, group.addChildren([rfis])]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  return render(
    <I18nextProvider i18n={i18n}>
      <RouterProvider router={router} />
    </I18nextProvider>,
  );
}

describe('side navigation, project-scoped entries', () => {
  it('hides_a_project_entry_outside_a_project', async () => {
    await renderAt('/', [projectEntry]);
    expect(screen.queryByRole('link', { name: 'Document control' })).not.toBeInTheDocument();
  });

  it('links_a_project_entry_to_the_project_in_the_url', async () => {
    await renderAt('/projects/p-1/rfis', [projectEntry]);
    expect(screen.getByRole('link', { name: 'Document control' })).toHaveAttribute(
      'href',
      '/projects/p-1/rfis',
    );
  });

  it('keeps_the_permission_rule_for_a_project_entry', async () => {
    await renderAt(
      '/projects/p-1/rfis',
      [{ ...projectEntry, requiredPermission: 'x:y' }],
      () => false,
    );
    expect(screen.queryByRole('link', { name: 'Document control' })).not.toBeInTheDocument();
  });
});
