import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { beforeEach, describe, expect, it } from 'vitest';
import { InboxIcon } from '../components/ui';
import { createI18n } from '../i18n';
import { DisabledModulesProvider } from './module-switches';
import { createNavRegistry, NavRegistryProvider, type NavGroup } from './nav-registry';
import { PermissionsProvider } from './permissions';
import { SideNav } from './side-nav';

const MONEY: NavGroup = { id: 'money', order: 200, label: { en: 'Money', ar: 'المالية' } };
const PEOPLE: NavGroup = { id: 'people', order: 100, label: { en: 'People', ar: 'العاملون' } };

const entry = (id: string, en: string, group: NavGroup, requiredPermission?: string) => ({
  moduleId: 'health' as const,
  id,
  label: { en, ar: `${en} ع` },
  icon: InboxIcon,
  to: `/${group.id}/${id}`,
  scope: 'app' as const,
  group,
  order: 100,
  ...(requiredPermission === undefined ? {} : { requiredPermission }),
});

const entries = [
  entry('claims', 'Claims', MONEY),
  entry('budget', 'Budget', MONEY),
  entry('workers', 'Workers', PEOPLE),
];

async function renderAt(path: string, language = 'en', list = entries) {
  const i18n = await createI18n({
    storage: window.localStorage,
    browserLanguages: [language],
    root: document.documentElement,
  });
  const rootRoute = createRootRoute({
    component: () => (
      <PermissionsProvider can={(permission) => permission !== 'none'}>
        <DisabledModulesProvider disabled={[]}>
          <NavRegistryProvider registry={createNavRegistry(list)}>
            <SideNav />
          </NavRegistryProvider>
        </DisabledModulesProvider>
      </PermissionsProvider>
    ),
  });
  const routes = ['/', '/money/claims', '/money/budget', '/people/workers'].map((at) =>
    createRoute({ getParentRoute: () => rootRoute, path: at }),
  );
  const router = createRouter({
    routeTree: rootRoute.addChildren(routes),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  const view = render(
    <I18nextProvider i18n={i18n}>
      <RouterProvider router={router} />
    </I18nextProvider>,
  );
  await screen.findByRole('navigation');
  return view;
}

const heading = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  window.localStorage.clear();
});

describe('menu groups', () => {
  it('starts_closed_in_the_order_of_the_groups_and_opens_on_demand', async () => {
    await renderAt('/');
    const names = screen.getAllByRole('button', { name: /^(Money|People)$/ });
    expect(names.map((button) => button.textContent)).toEqual(['People', 'Money']);
    expect(heading('Money')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: 'Claims' })).toBeNull();

    await userEvent.click(heading('Money'));

    expect(heading('Money')).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByRole('list', { name: 'Money' });
    expect(within(list).getAllByRole('link')).toHaveLength(2);
  });

  it('remembers_what_was_opened', async () => {
    const first = await renderAt('/');
    await userEvent.click(heading('People'));
    first.unmount();

    await renderAt('/');

    expect(heading('People')).toHaveAttribute('aria-expanded', 'true');
    expect(heading('Money')).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens_the_group_of_the_page_one_is_on_and_marks_it_when_closed', async () => {
    await renderAt('/money/claims');
    expect(heading('Money')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: 'Claims' })).toHaveAttribute('aria-current', 'page');

    await userEvent.click(heading('Money'));

    expect(heading('Money')).toHaveAttribute('aria-expanded', 'false');
    expect(heading('Money')).toHaveAttribute('data-current', 'true');
    expect(heading('People')).not.toHaveAttribute('data-current');
  });

  it('shows_every_link_and_no_heading_button_on_the_icon_rail', async () => {
    await renderAt('/');
    await userEvent.click(screen.getByRole('button', { name: 'Collapsible navigation' }));

    expect(screen.queryByRole('button', { name: 'Money' })).toBeNull();
    expect(screen.getAllByRole('link')).toHaveLength(3);
    expect(screen.getByRole('list', { name: 'Money' })).toBeInTheDocument();
  });

  it('has_no_heading_for_a_group_the_person_may_not_see', async () => {
    await renderAt('/', 'en', [
      entry('claims', 'Claims', MONEY, 'none'),
      entry('workers', 'Workers', PEOPLE),
    ]);
    expect(screen.queryByRole('button', { name: 'Money' })).toBeNull();
    expect(heading('People')).toBeInTheDocument();
  });

  it('speaks_arabic', async () => {
    await renderAt('/money/claims', 'ar');
    expect(heading('المالية')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Claims ع' })).toBeInTheDocument();
  });
});
