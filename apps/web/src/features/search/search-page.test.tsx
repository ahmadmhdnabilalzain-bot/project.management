import { searchRoute, type RouteContract, type SearchResponse } from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../api/client';
import { ApiError } from '../../api/errors';
import { physicalDirectionClasses, seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

const PAGE = `/projects/${TEST_PROJECT.projectId}/search`;
const ID = '00000000-0000-4000-8000-000000000001';
const OTHER_ID = '00000000-0000-4000-8000-000000000002';

const hit = (over: Partial<SearchResponse['groups'][number]['items'][number]> = {}) => ({
  id: ID,
  ref: 'RFI-MT1-0001',
  titleEn: 'Podium membrane',
  titleAr: null,
  snippet: [
    { text: 'Which ', match: false },
    { text: 'membrane', match: true },
    { text: ' applies?', match: false },
  ],
  updatedAt: '2026-05-01T08:00:00.000Z',
  ...over,
});

const FOUND: SearchResponse = {
  total: 8,
  groups: [
    { kind: 'drawing', total: 1, items: [hit({ ref: 'A-101', titleEn: 'Podium plan' })] },
    { kind: 'rfi', total: 7, items: [hit()] },
  ],
};

async function open(path: string, answer: SearchResponse | ApiError = FOUND, language?: 'ar') {
  const call = vi.fn((route: RouteContract) => {
    if (route.operationId !== searchRoute.operationId) {
      return Promise.reject(new Error(`Unexpected ${route.operationId}`));
    }
    return answer instanceof ApiError
      ? Promise.reject(answer)
      : Promise.resolve({ status: 200, data: answer });
  });
  const app = await renderApp({
    path,
    permissions: ['rfi:view'],
    apiClient: { call } as unknown as ApiClient,
    ...(language ? { language } : {}),
  });
  const asked = () => call.mock.calls.map((args) => (args as unknown[])[1] as { query: object });
  return { ...app, call, asked };
}

const box = () => screen.findByRole('searchbox', { name: 'Search this project' });

describe('search', () => {
  it('is_in_the_menu_of_whoever_has_a_section_to_search', async () => {
    await open(PAGE);

    const nav = await screen.findByRole('navigation', { name: 'Main navigation' });
    expect(await within(nav).findByRole('link', { name: 'Search' })).toHaveAttribute('href', PAGE);
  });

  it('asks_nothing_before_a_query', async () => {
    const { call } = await open(PAGE);

    await box();
    expect(call).not.toHaveBeenCalled();
  });

  it('shows_results_by_kind_with_links_and_the_matching_words_marked', async () => {
    const { asked } = await open(PAGE);

    await userEvent.type(await box(), '  membrane {Enter}');

    const rfis = await screen.findByRole('region', { name: /Requests for information/ });
    expect(asked().at(-1)?.query).toMatchObject({ q: 'membrane', limit: '5' });
    const link = within(rfis).getByRole('link', { name: /RFI-MT1-0001.*Podium membrane/ });
    expect(link).toHaveAttribute(
      'href',
      `/projects/${TEST_PROJECT.projectId}/document-control/rfis/${ID}`,
    );
    expect(rfis.querySelector('mark')).toHaveTextContent('membrane');
    // The words keep their own direction without moving their line to the other side of the page.
    const isolated = rfis.querySelector('mark')?.closest('bdi');
    expect(isolated).not.toBeNull();
    expect(isolated?.parentElement).not.toHaveAttribute('dir');
    const drawings = screen.getByRole('region', { name: /Drawings/ });
    expect(within(drawings).getByRole('link', { name: /A-101/ })).toHaveAttribute(
      'href',
      `/projects/${TEST_PROJECT.projectId}/document-control/drawings/${ID}`,
    );
    expect(screen.getByRole('status')).toHaveTextContent('8 results');
  });

  it('opens_every_result_of_one_kind', async () => {
    const { asked, router } = await open(`${PAGE}?q=membrane`);

    await userEvent.click(await screen.findByRole('link', { name: 'Show all 7' }));

    await waitFor(() => {
      expect(asked().at(-1)?.query).toMatchObject({ q: 'membrane', kind: 'rfi', limit: '50' });
    });
    expect(router.state.location.search).toMatchObject({ q: 'membrane', kind: 'rfi' });
  });

  it('says_that_one_letter_is_not_enough', async () => {
    const { call } = await open(PAGE);

    await userEvent.type(await box(), 'a{Enter}');

    expect(await screen.findByText('Type at least 2 characters.')).toBeInTheDocument();
    expect(call).not.toHaveBeenCalled();
  });

  it('says_when_nothing_is_found', async () => {
    await open(`${PAGE}?q=zinc`, { total: 0, groups: [] });

    expect(await screen.findByText('Nothing found')).toBeInTheDocument();
  });

  it('lists_partial_matches_apart_and_leaves_them_out_of_the_count', async () => {
    await open(`${PAGE}?q=zinc%20membrane`, {
      total: 1,
      groups: [
        {
          kind: 'rfi',
          total: 1,
          items: [hit(), hit({ id: OTHER_ID, ref: 'RFI-MT1-0002', partial: true })],
        },
      ],
    });

    const rfis = await screen.findByRole('region', { name: 'Requests for information (1)' });
    const [whole, partly] = within(rfis).getAllByRole('list');
    if (!whole || !partly) throw new Error('Two lists are expected.');
    expect(within(whole).getByRole('link', { name: /RFI-MT1-0001/ })).toBeInTheDocument();
    expect(within(whole).queryByRole('link', { name: /RFI-MT1-0002/ })).not.toBeInTheDocument();
    expect(within(partly).getByRole('link', { name: /RFI-MT1-0002/ })).toBeInTheDocument();
    const heading = within(rfis).getByRole('heading', { name: 'Holds only some of the words' });
    expect(partly.compareDocumentPosition(heading)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    expect(screen.queryByRole('link', { name: /Show all/ })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1 result');
  });

  it('shows_partial_matches_where_no_record_holds_every_word', async () => {
    await open(`${PAGE}?q=zinc%20membrane`, {
      total: 0,
      groups: [{ kind: 'rfi', total: 0, items: [hit({ partial: true })] }],
    });

    const rfis = await screen.findByRole('region', { name: 'Requests for information' });
    expect(within(rfis).getByRole('link', { name: /RFI-MT1-0001/ })).toBeInTheDocument();
    expect(screen.queryByText('Nothing found')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'No record holds all the words. These hold some of them.',
    );
  });

  it('keeps_a_number_typed_in_the_address_as_words', async () => {
    const { asked } = await open(`${PAGE}?q=0042`);

    await screen.findByRole('status');
    expect(asked().at(-1)?.query).toMatchObject({ q: '0042' });
  });

  it('shows_a_refusal_and_asks_again', async () => {
    const refused = new ApiError({
      code: 'RATE_LIMITED',
      message: 'x',
      operation: searchRoute.operationId,
      status: 429,
    });
    const { call } = await open(`${PAGE}?q=membrane`, refused);

    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));

    await waitFor(() => {
      expect(call).toHaveBeenCalledTimes(2);
    });
  });

  it.each([undefined, 'ar' as const])('has_no_accessibility_violations (%s)', async (language) => {
    const { container } = await open(`${PAGE}?q=membrane`, FOUND, language);

    await screen.findAllByRole('link', { name: /RFI-MT1-0001/ });
    expect(await seriousViolations()).toEqual([]);
    expect(physicalDirectionClasses(container)).toEqual([]);
  });
});
