/** The showcase in the real app, with the example area added. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { seriousViolations, physicalDirectionClasses } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';
import type * as Areas from './areas';

vi.mock('virtual:showcase', () => import('./shell'));
vi.mock('./areas', async (original) => {
  const { area } = await import('./_example/area');
  const real = await original<typeof Areas>();
  return { ...real, AREAS: [area] };
});

const base = `/projects/${TEST_PROJECT.projectId}/preview/_example`;
const consultant = { ...TEST_PROJECT, partyType: 'lead_consultant' };

describe('a showcase area', () => {
  it('lists_its_records_under_one_heading_with_the_preview_mark', async () => {
    await renderApp({ path: `${base}/items` });

    expect(await screen.findByRole('heading', { level: 1, name: 'Items' })).toBeInTheDocument();
    expect(screen.getByText('Preview')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Door hardware schedule' })).toHaveAttribute(
      'href',
      `${base}/items/999-EX-02`,
    );
    expect(screen.getByRole('status')).toHaveTextContent('2 of 2');
    expect(await seriousViolations()).toEqual([]);
    expect(physicalDirectionClasses(document.body)).toEqual([]);
  });

  it('keeps_search_and_filter_in_the_address', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp({ path: `${base}/items` });
    await screen.findByRole('link', { name: 'Door hardware schedule' });

    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'closed');

    expect(screen.getByRole('status')).toHaveTextContent('1 of 2');
    expect(router.state.location.search).toMatchObject({ status: 'closed' });
    expect(screen.getByRole('option', { name: 'open (1)' })).toBeInTheDocument();
  });

  it('opens_a_view_from_its_address', async () => {
    await renderApp({ path: `${base}/items?q=window` });

    expect(await screen.findByText('1 of 2')).toBeInTheDocument();
  });

  it('shows_a_record_and_what_is_linked_to_it', async () => {
    await renderApp({ path: `${base}/items/999-EX-01` });

    expect(await screen.findByRole('link', { name: 'What it leads to' })).toHaveAttribute(
      'href',
      `${base}/costs/999-EX-01`,
    );
    expect(await seriousViolations()).toEqual([]);
  });

  it('reads_in_arabic', async () => {
    await renderApp({ path: `${base}/items`, language: 'ar' });

    expect(await screen.findByText('معاينة')).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('has_its_pages_in_the_menu', async () => {
    await renderApp({ path: `${base}/items` });
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });

    expect(await within(nav).findByRole('link', { name: 'Costs' })).toHaveAttribute(
      'href',
      `${base}/costs`,
    );
  });
});

describe('what a party may see', () => {
  it('keeps_a_page_out_of_the_menu_of_a_party_it_is_not_for', async () => {
    await renderApp({ path: `${base}/items`, projects: [consultant] });
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });

    await within(nav).findByRole('link', { name: 'Items' });
    expect(within(nav).queryByRole('link', { name: 'Costs' })).toBeNull();
  });

  it('answers_not_found_at_the_address_of_such_a_page', async () => {
    await renderApp({ path: `${base}/costs`, projects: [consultant] });

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });

  it('closes_the_area_when_its_module_is_off', async () => {
    await renderApp({ path: `${base}/items`, disabledModules: ['attendance'] });

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Costs' })).toBeNull();
  });
});

describe('a register on a narrow screen', () => {
  it('shows_each_row_with_its_labels_instead_of_a_table', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 1199px)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    await renderApp({ path: `${base}/items` });

    const list = await screen.findByRole('list', { name: 'Items' });
    expect(within(list).getByRole('link', { name: 'Door hardware schedule' })).toBeInTheDocument();
    expect(within(list).getAllByText('AED')).toHaveLength(2);
    expect(screen.queryByRole('table')).toBeNull();
    expect(await seriousViolations()).toEqual([]);
    vi.unstubAllGlobals();
  });
});
