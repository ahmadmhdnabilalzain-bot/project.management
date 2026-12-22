import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { HomeIcon, PageHeader, PulseIcon } from '../components/ui';
import { physicalDirectionClasses, seriousViolations } from '../test/axe';
import { renderApp } from '../test/render-app';
import { renderUi } from '../test/render-ui';
import { DisabledModulesProvider } from './module-switches';
import { createNavRegistry, NavRegistryProvider, NAV_ORDER, type NavEntry } from './nav-registry';
import { PermissionsProvider } from './permissions';
import { ProjectSwitcher } from './project-switcher';
import { SideNav } from './side-nav';

const home: NavEntry = {
  moduleId: 'health',
  id: 'home',
  labelKey: 'nav.home',
  icon: HomeIcon,
  to: '/',
  order: NAV_ORDER.home,
  isExact: true,
  scope: 'app',
};
const status: NavEntry = {
  moduleId: 'health',
  id: 'status',
  labelKey: 'nav.status',
  icon: PulseIcon,
  to: '/status',
  order: NAV_ORDER.system,
  scope: 'app',
};

describe('navigation registry', () => {
  it('lists_entries_by_order_then_id', () => {
    const registry = createNavRegistry([status, home]);
    registry.register({ ...home, id: 'a-module', order: NAV_ORDER.module });
    registry.register({ ...home, id: 'b-module', order: NAV_ORDER.module });
    expect(registry.entries().map((entry) => entry.id)).toEqual([
      'home',
      'a-module',
      'b-module',
      'status',
    ]);
  });

  it('rejects_a_duplicate_id_instead_of_silently_replacing_an_entry', () => {
    const registry = createNavRegistry([home]);
    expect(() => {
      registry.register(home);
    }).toThrow('Navigation entry "home" is registered twice.');
  });
});

describe('SideNav', () => {
  const protectedEntry: NavEntry = {
    ...status,
    id: 'secret-module',
    requiredPermission: 'rfi:read',
  };

  function renderNav(can: (permission: string) => boolean) {
    return renderUi(
      <DisabledModulesProvider disabled={[]}>
        <NavRegistryProvider registry={createNavRegistry([home, protectedEntry])}>
          <PermissionsProvider can={can}>
            <SideNav />
          </PermissionsProvider>
        </NavRegistryProvider>
      </DisabledModulesProvider>,
    );
  }

  it('shows_only_registered_entries_and_hides_one_whose_permission_is_not_granted', async () => {
    await renderNav(() => false);
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Home']);
  });

  it('shows_an_entry_when_its_permission_is_granted', async () => {
    const can = vi.fn((permission: string) => permission === 'rfi:read');
    await renderNav(can);
    expect(screen.getByRole('link', { name: 'System status' })).toHaveAttribute('href', '/status');
    expect(can).toHaveBeenCalledWith('rfi:read');
  });

  it('denies_by_default_when_no_permission_source_is_provided', async () => {
    await renderUi(
      <DisabledModulesProvider disabled={[]}>
        <NavRegistryProvider registry={createNavRegistry([home, protectedEntry])}>
          <SideNav />
        </NavRegistryProvider>
      </DisabledModulesProvider>,
    );
    expect(screen.queryByRole('link', { name: 'System status' })).not.toBeInTheDocument();
  });

  it('collapses_to_an_icon_rail_that_keeps_every_link_named', async () => {
    await renderNav(() => true);
    const toggle = screen.getByRole('button', { name: 'Collapsible navigation' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await userEvent.click(toggle);

    // The name stays fixed; only the state changes.
    expect(screen.getByRole('button', { name: 'Collapsible navigation' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('title', 'Home');
    expect(screen.getByRole('link', { name: 'System status' })).toBeInTheDocument();
  });

  it('toggles_with_the_keyboard', async () => {
    await renderNav(() => true);
    const toggle = screen.getByRole('button', { name: 'Collapsible navigation' });
    toggle.focus();
    await userEvent.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveFocus();
  });

  it('mirrors_the_expand_chevron_in_right_to_left', async () => {
    await renderNav(() => true);
    await userEvent.click(screen.getByRole('button', { name: 'Collapsible navigation' }));
    const icon = screen
      .getByRole('button', { name: 'Collapsible navigation' })
      .querySelector('svg');
    expect(icon).toHaveClass('rtl:-scale-x-100');
  });

  describe('with many entries on a narrow screen', () => {
    const many: NavEntry[] = Array.from({ length: 8 }, (_, index) => ({
      ...status,
      id: `module-${String(index)}`,
      order: NAV_ORDER.module + index,
    }));

    it('scrolls_the_row_sideways_instead_of_overflowing_the_page', async () => {
      await renderUi(
        <DisabledModulesProvider disabled={[]}>
          <NavRegistryProvider registry={createNavRegistry([home, ...many])}>
            <SideNav />
          </NavRegistryProvider>
        </DisabledModulesProvider>,
      );
      const links = within(
        screen.getByRole('navigation', { name: 'Main navigation' }),
      ).getAllByRole('link');
      expect(links).toHaveLength(9);
      const list = links[0]?.closest('ul');
      expect(list).toHaveClass('overflow-x-auto');
      // Entries keep their width instead of shrinking and wrapping their labels.
      expect(links.every((link) => link.closest('li')?.classList.contains('shrink-0'))).toBe(true);
    });

    it('scrolls_a_focused_entry_into_view_for_keyboard_users', async () => {
      await renderUi(
        <DisabledModulesProvider disabled={[]}>
          <NavRegistryProvider registry={createNavRegistry([home, ...many])}>
            <SideNav />
          </NavRegistryProvider>
        </DisabledModulesProvider>,
      );
      const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
      scrollIntoView.mockClear();
      const last = screen.getAllByRole('link').at(-1);
      expect(last).toBeDefined();
      last?.focus();
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    });
  });
});

describe('PageHeader breadcrumbs', () => {
  it('mirrors_the_separator_chevron_in_right_to_left', async () => {
    await renderUi(
      <PageHeader title="RFI-12" breadcrumbs={[{ label: 'RFIs', to: '/' }, { label: 'RFI-12' }]} />,
    );
    const separator = screen.getByRole('navigation', { name: 'Breadcrumb' }).querySelector('svg');
    expect(separator).toHaveClass('rtl:-scale-x-100');
  });
});

describe('ProjectSwitcher', () => {
  const projects = [
    { id: 'p1', name: 'Marina Tower', code: 'MT-01' },
    { id: 'p2', name: 'Palm Villas' },
  ];

  it('says_no_project_is_selected_and_opens_with_aria_expanded', async () => {
    await renderUi(
      <ProjectSwitcher projects={projects} selectedId={undefined} onSelect={() => undefined} />,
    );
    const trigger = screen.getByRole('button', { name: 'Switch project' });
    expect(trigger).toHaveTextContent('No project selected');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
  });

  it('shows_a_proper_empty_state_when_there_are_no_projects', async () => {
    await renderUi(
      <ProjectSwitcher projects={[]} selectedId={undefined} onSelect={() => undefined} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Switch project' }));
    expect(await screen.findByRole('heading', { name: 'No projects yet' })).toBeInTheDocument();
    expect(screen.getByText('Projects you are added to will appear here.')).toBeInTheDocument();
  });

  it('lists_projects_marks_the_selected_one_and_reports_a_choice', async () => {
    const onSelect = vi.fn();
    await renderUi(<ProjectSwitcher projects={projects} selectedId="p2" onSelect={onSelect} />);
    expect(screen.getByRole('button', { name: 'Switch project' })).toHaveTextContent('Palm Villas');
    await userEvent.click(screen.getByRole('button', { name: 'Switch project' }));

    expect(await screen.findByRole('button', { name: /Palm Villas/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await userEvent.click(screen.getByRole('button', { name: /Marina Tower/ }));

    expect(onSelect).toHaveBeenCalledWith('p1');
    expect(screen.getByRole('button', { name: 'Switch project' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.getByRole('button', { name: 'Switch project' })).toHaveFocus();
  });

  it('shows_a_loading_status_while_projects_load', async () => {
    await renderUi(
      <ProjectSwitcher projects={[]} selectedId={undefined} isLoading onSelect={() => undefined} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Switch project' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Loading projects…');
  });

  it('shows_the_error_state_when_projects_fail_to_load', async () => {
    await renderUi(
      <ProjectSwitcher
        projects={[]}
        selectedId={undefined}
        error={new Error('boom')}
        onSelect={() => undefined}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Switch project' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Projects could not be loaded');
    expect(screen.getByRole('alert')).not.toHaveTextContent('boom');
  });

  it('closes_with_escape_and_returns_focus_to_the_trigger', async () => {
    await renderUi(
      <ProjectSwitcher projects={projects} selectedId={undefined} onSelect={() => undefined} />,
    );
    const trigger = screen.getByRole('button', { name: 'Switch project' });
    await userEvent.click(trigger);
    await userEvent.keyboard('{Escape}');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });

  it('anchors_the_panel_to_the_viewport_on_narrow_screens_so_it_cannot_overflow', async () => {
    await renderUi(
      <ProjectSwitcher projects={projects} selectedId={undefined} onSelect={() => undefined} />,
    );
    const trigger = screen.getByRole('button', { name: 'Switch project' });
    await userEvent.click(trigger);
    await screen.findByRole('button', { name: /Marina Tower/ });
    const panel = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
    // jsdom has no layout: the real overflow check is e2e/frame.spec.ts. This pins the classes.
    expect(panel).toHaveClass('max-md:fixed', 'max-md:inset-x-4', 'max-md:w-auto');
  });

  it('renders_arabic_labels', async () => {
    await renderUi(
      <ProjectSwitcher projects={[]} selectedId={undefined} onSelect={() => undefined} />,
      {
        language: 'ar',
      },
    );
    await userEvent.click(screen.getByRole('button', { name: 'تبديل المشروع' }));
    expect(await screen.findByRole('heading', { name: 'لا توجد مشاريع بعد' })).toBeInTheDocument();
  });
});

describe.each([
  { language: 'en', dir: 'ltr' },
  { language: 'ar', dir: 'rtl' },
] as const)('the app frame in $language ($dir)', ({ language, dir }) => {
  it('lays_out_the_top_bar_side_navigation_and_page_header_in_the_right_direction', async () => {
    await renderApp({ language });
    await screen.findByRole('heading', { level: 1 });

    expect(document.documentElement.dir).toBe(dir);
    const header = screen.getAllByRole('banner')[0];
    expect(header).toBeDefined();
    expect(
      screen.getByRole('button', { name: language === 'en' ? 'Switch project' : 'تبديل المشروع' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('navigation', {
        name: language === 'en' ? 'Main navigation' : 'التنقل الرئيسي',
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('main')).toBeInTheDocument();
  });

  it('uses_only_logical_direction_classes_so_the_frame_mirrors', async () => {
    await renderApp({ language });
    await screen.findByRole('heading', { level: 1 });
    expect(physicalDirectionClasses(document.body)).toEqual([]);
  });

  it('shows_the_empty_my_work_inbox_on_home', async () => {
    await renderApp({ language });
    const title = language === 'en' ? 'Nothing needs your action' : 'لا شيء يتطلب إجراءً منك';
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
  });

  it('has_no_serious_axe_violations_with_the_menus_open', async () => {
    await renderApp({ language, projects: [] });
    await screen.findByRole('heading', { level: 1 });
    await userEvent.click(
      screen.getByRole('button', { name: language === 'en' ? 'Switch project' : 'تبديل المشروع' }),
    );
    await screen.findByRole('heading', { level: 3 });
    expect(await seriousViolations()).toEqual([]);
  });

  it('keeps_the_side_navigation_toggle_working', async () => {
    await renderApp({ language });
    await screen.findByRole('heading', { level: 1 });
    const toggle = screen
      .getAllByRole('button', { expanded: true })
      .find((button) => button.getAttribute('aria-controls') !== null && button.closest('nav'));
    expect(toggle).toBeDefined();
    if (toggle) await userEvent.click(toggle);
    await waitFor(() => {
      expect(
        screen.getAllByRole('button', { expanded: false }).some((button) => button.closest('nav')),
      ).toBe(true);
    });
  });
});
