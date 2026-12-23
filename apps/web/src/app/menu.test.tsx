import { DOCUMENT_CONTROL_PERMISSIONS, QUALITY_PERMISSIONS } from '@pm/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../test/render-app';
import { TEST_PROJECT, testUser } from '../test/fake-api';
import { createAppNavRegistry } from './navigation';

const entries = createAppNavRegistry().entries();

describe('menu registry', () => {
  it('gives_every_entry_its_own_icon', () => {
    expect(new Set(entries.map((entry) => entry.icon)).size).toBe(entries.length);
  });

  it('shows_system_status_only_with_the_administrator_permission', () => {
    expect(entries.find((entry) => entry.id === 'status')?.requiredPermission).toBe('tenant:admin');
  });

  it('draws_every_icon_at_one_size_and_one_stroke_width', async () => {
    const permissions = entries.flatMap((entry) => entry.requiredPermission ?? []);
    const companyPermissions = entries.flatMap((entry) => entry.requiredCompanyPermission ?? []);
    await renderApp({
      path: `/projects/${TEST_PROJECT.projectId}`,
      permissions,
      user: testUser({ companyPermissions }),
    });
    const nav = await screen.findByRole('navigation', { name: 'Main navigation' });
    await within(nav).findByRole('link', { name: 'Quality' });
    // A group of the menu starts closed.
    await userEvent.click(within(nav).getByRole('button', { name: 'Company and staff' }));

    const icons = within(nav)
      .getAllByRole('link')
      .map((link) => link.querySelector('svg'));
    expect(icons).toHaveLength(entries.length);
    const drawn = icons.map(
      (icon) =>
        `${icon?.getAttribute('class') ?? ''} ${icon?.getAttribute('stroke-width') ?? ''} ${icon?.getAttribute('viewBox') ?? ''}`,
    );
    expect(new Set(drawn).size).toBe(1);
  });
});

describe('project front page', () => {
  const path = `/projects/${TEST_PROJECT.projectId}`;

  it('shows_the_code_the_role_and_only_the_sections_the_server_grants', async () => {
    await renderApp({ path, permissions: [QUALITY_PERMISSIONS.viewInspections] });
    const nav = await screen.findByRole('navigation', { name: 'Main navigation' });

    expect(await within(nav).findByRole('link', { name: 'Quality' })).toHaveAttribute(
      'href',
      `${path}/quality`,
    );
    expect(within(nav).queryByRole('link', { name: /Drawings/ })).toBeNull();
    // The page does not repeat the menu.
    expect(within(screen.getByRole('main')).queryByRole('link', { name: /Quality/ })).toBeNull();
    expect(screen.getByRole('main')).toHaveTextContent(TEST_PROJECT.code ?? '');
    expect(screen.getByRole('main')).toHaveTextContent('Main contractor');
    expect(screen.getByRole('main')).toHaveTextContent('Gulf Build');
  });

  it('says_so_when_no_section_is_open', async () => {
    await renderApp({ path, permissions: [] });
    expect(
      await screen.findByText('No section of this project is open to you yet.'),
    ).toBeInTheDocument();
  });

  it('lists_both_sections_in_arabic', async () => {
    await renderApp({
      path,
      language: 'ar',
      permissions: [QUALITY_PERMISSIONS.viewInspections, DOCUMENT_CONTROL_PERMISSIONS.viewRegister],
    });
    const nav = await screen.findByRole('navigation', { name: 'التنقل الرئيسي' });
    expect(await within(nav).findAllByRole('link', { name: /المخططات|الجودة/ })).toHaveLength(2);
    expect(screen.getByRole('main')).toHaveTextContent('المقاول الرئيسي');
  });
});
