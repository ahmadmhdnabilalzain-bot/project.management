import { listDrawingsRoute } from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { drawing, fakeDrawings, SECOND, type FakeDrawings } from '../../test/fake-drawings';
import { renderApp } from '../../test/render-app';

const PATH = `/projects/${TEST_PROJECT.projectId}/document-control`;

async function open(server: FakeDrawings = {}, path = PATH, language: 'en' | 'ar' = 'en') {
  const drawings = fakeDrawings(server);
  const app = await renderApp({ path, language, apiClient: drawings.client });
  return { ...app, drawings };
}

const sentQuery = (drawings: ReturnType<typeof fakeDrawings>) =>
  drawings.call.mock.calls
    .filter(([route]) => route.operationId === listDrawingsRoute.operationId)
    .at(-1)?.[1]?.query;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('drawing register', () => {
  it('shows_the_number_printed_on_the_sheet_beside_ours', async () => {
    await open({ pages: [[drawing({ sheetNumber: 'HV-220/7' })]] });

    expect(await screen.findByText('HV-220/7')).toBeInTheDocument();
    expect(screen.getByText(drawing().ref)).toBeInTheDocument();
  });

  it('lists_each_drawing_with_the_revision_that_is_current', async () => {
    await open();
    const table = await screen.findByRole('table', { name: 'Drawing register' });
    const first = await within(table).findByRole('row', { name: /MT-AR-L05-202/ });
    expect(first).toHaveTextContent('Level 5 toilet core layout');
    expect(first).toHaveTextContent('C02');
    expect(first).toHaveTextContent('Current');
    expect(first).toHaveTextContent('12 Dec 2026');
    expect(within(table).getByRole('row', { name: /MT-ST-L05-110/ })).toHaveTextContent(
      'Not published',
    );
  });

  it('sends_the_filters_of_the_address_and_ignores_values_it_does_not_know', async () => {
    const { drawings } = await open(
      {},
      `${PATH}?q=slab&drawingType=shop_drawing&container=nonsense`,
    );
    await screen.findByRole('link', { name: 'MT-ST-L05-110' });
    expect(sentQuery(drawings)).toEqual({
      q: 'slab',
      'filter[drawingType]': 'shop_drawing',
      cursor: '',
    });
  });

  it('puts_a_search_in_the_address_so_that_it_can_be_sent', async () => {
    const { drawings, router } = await open();
    await userEvent.type(await screen.findByLabelText('Search number or title'), 'slab{Enter}');
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ q: 'slab' });
    });
    await waitFor(() => {
      expect(sentQuery(drawings)).toMatchObject({ q: 'slab' });
    });
  });

  it('asks_for_every_code_a_project_may_use_for_the_discipline_chosen', async () => {
    const { drawings } = await open();
    await userEvent.selectOptions(await screen.findByLabelText('Discipline'), 'Architecture');
    await waitFor(() => {
      expect(sentQuery(drawings)).toMatchObject({
        'filter[disciplineCode]': 'architecture,ar,arc,arch',
      });
    });
  });

  it.each([
    ['ARC', 'architecture,ar,arc,arch'],
    ['str', 'structure,st,str'],
    ['ZZ', 'ZZ'],
  ])('sends_the_address_code_%s_as_%s', async (code, sent) => {
    const { drawings } = await open({}, `${PATH}?disciplineCode=${code}`);
    await screen.findByRole('link', { name: 'MT-AR-L05-202' });
    expect(sentQuery(drawings)).toMatchObject({ 'filter[disciplineCode]': sent });
  });

  it('applies_a_select_at_once_and_the_search_after_a_pause', async () => {
    const { router, drawings } = await open();
    await userEvent.selectOptions(await screen.findByLabelText('Discipline'), 'Structure');
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ disciplineCode: 'structure' });
    });
    await userEvent.type(screen.getByLabelText('Search number or title'), 'slab');
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ disciplineCode: 'structure', q: 'slab' });
    });
    await waitFor(() => {
      expect(sentQuery(drawings)).toMatchObject({ 'filter[disciplineCode]': 'structure,st,str' });
    });
  });

  it('keeps_the_filters_in_a_sheet_on_a_phone_and_counts_the_active_ones', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 767px)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    await open({}, `${PATH}?container=published`);
    expect(await screen.findByRole('button', { name: 'Filters (1)' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Discipline')).not.toBeInTheDocument();
  });

  it('loads_the_next_page_and_says_how_many_are_loaded', async () => {
    await open({ pages: [[drawing()], [SECOND]] });
    expect(await screen.findByText('Showing 1')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('2 drawings')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('tells_an_empty_register_apart_from_filters_that_match_nothing', async () => {
    const { router } = await open({ pages: [[]] }, `${PATH}?q=zzz`);
    expect(await screen.findByText('Nothing matches these filters')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('No drawings yet')).toBeInTheDocument();
    expect(router.state.location.search).toEqual({});
  });

  it('shows_a_failure_with_the_request_id_and_can_try_again', async () => {
    const server: FakeDrawings = { failure: refusal(500, 'INTERNAL_ERROR', 'listDrawings') };
    await open(server);
    expect(await screen.findByRole('alert')).toHaveTextContent('req-test');
    server.failure = undefined;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'MT-AR-L05-202' })).toBeInTheDocument();
  });

  it('takes_the_rows_away_when_the_server_refuses_a_refresh', async () => {
    const server: FakeDrawings = {};
    const { queryClient } = await open(server);
    await screen.findByRole('link', { name: 'MT-AR-L05-202' });
    server.failure = refusal(403, 'FORBIDDEN', 'listDrawings');
    await queryClient.refetchQueries();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'MT-AR-L05-202' })).not.toBeInTheDocument();
  });

  it('is_a_list_on_a_phone', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 767px)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    await open();
    const list = await screen.findByRole('list', { name: 'Drawing register' });
    expect(await within(list).findAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('reads_in_arabic_with_the_arabic_title_and_the_month_spelled_out', async () => {
    await open({}, PATH, 'ar');
    expect(await screen.findByRole('heading', { level: 1, name: 'المخططات' })).toBeInTheDocument();
    expect(await screen.findByText('مخطط دورات المياه للطابق الخامس')).toBeInTheDocument();
    expect(screen.getAllByText('12 ديسمبر 2026').length).toBeGreaterThan(0);
  });

  it.each([
    ['en', 'Issued for construction, no contract revision published yet', 'Current'],
    ['ar', 'صدر للتنفيذ، ولم تُنشر مراجعة تعاقدية بعد', 'ساري'],
  ] as const)(
    'calls_no_preliminary_revision_current_while_a_contract_one_is_awaited (%s)',
    async (language, sentence, current) => {
      const awaited = drawing({ drawingType: 'ifc', contractRevisionPending: true });

      await open({ pages: [[awaited]] }, PATH, language);

      const row = await screen.findByRole('row', { name: /MT-AR-L05-202/ });
      expect(row).toHaveTextContent(sentence);
      expect(row).not.toHaveTextContent(current);
    },
  );
});
