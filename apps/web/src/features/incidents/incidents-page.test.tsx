import {
  incidentChoicesSchema,
  incidentDetailSchema,
  type IncidentDetail,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../api/client';
import { ApiError } from '../../api/errors';
import { TEST_PROJECT } from '../../test/fake-api';
import { incident, INCIDENT_CHOICES } from '../../test/fake-incidents';
import { renderApp } from '../../test/render-app';

const LIST = `/projects/${TEST_PROJECT.projectId}/incidents`;

const apiError = (status: number, code: string) =>
  new ApiError({ status, code, message: code, operation: 'test' });

function server(
  record: IncidentDetail = incident(),
  { reads = true, reports = true, rows = [record], failure }: Options = {},
) {
  const call = vi.fn((route: RouteContract, _options?: unknown) => {
    const may: Readonly<Record<string, boolean>> = {
      listIncidents: reads,
      getIncident: reads,
      getIncidentChoices: reports,
    };
    if (may[route.operationId] === false) return Promise.reject(apiError(403, 'FORBIDDEN'));
    if (route.operationId === 'reportIncident' && failure) return Promise.reject(failure);
    const answers: Readonly<Record<string, unknown>> = {
      listIncidents: { items: rows, nextCursor: null },
      getIncidentChoices: INCIDENT_CHOICES,
    };
    return Promise.resolve({ status: 200, data: answers[route.operationId] ?? record });
  });
  return { client: { call } as unknown as ApiClient, call };
}
interface Options {
  readonly reads?: boolean;
  readonly reports?: boolean;
  readonly rows?: readonly IncidentDetail[];
  readonly failure?: ApiError;
}

const sent = (call: ReturnType<typeof server>['call']) =>
  call.mock.calls
    .filter(([route]) => route.operationId === 'reportIncident')
    .map(([, options]) => options);

async function fillReport(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Report an incident' }));
  const dialog = screen.getByRole('dialog');
  const pick = async (label: string) => {
    const select = within(dialog).getByLabelText(label);
    await user.selectOptions(select, within(select).getAllByRole('option')[1] ?? '');
  };
  await user.click(within(dialog).getByRole('button', { name: 'Add an injured person' }));
  await pick('What kind of event');
  await pick('Place');
  await pick('Employer of injured person 1');
  await user.type(within(dialog).getByLabelText('Day'), '2027-03-04');
  await user.type(within(dialog).getByLabelText('Time'), '09:30');
  await user.type(within(dialog).getByLabelText('What happened'), 'Cut a hand.');
  await user.type(within(dialog).getByLabelText('What other companies read'), 'A minor cut.');
  await user.click(within(dialog).getByRole('checkbox'));
  return dialog;
}

it('the_fake_records_are_what_the_contract_says', () => {
  incidentDetailSchema.strict().parse(incident());
  incidentChoicesSchema.strict().parse(INCIDENT_CHOICES);
});

describe('the incidents', () => {
  it('lists_what_the_caller_reads_with_place_and_company', async () => {
    await renderApp({ path: LIST, apiClient: server().client });
    const list = await screen.findByRole('list', { name: 'Incidents' });
    expect(within(list).getByRole('link', { name: 'MT1-INC-0002' })).toBeInTheDocument();
    expect(within(list).getByText('Main Contracting')).toBeInTheDocument();
    expect(within(list).getByText('B1 · Tower')).toBeInTheDocument();
    expect(within(list).getByText('Work is stopped')).toBeInTheDocument();
  });

  it('offers_no_report_to_who_may_not_report', async () => {
    await renderApp({ path: LIST, apiClient: server(incident(), { reports: false }).client });
    expect(await screen.findByRole('link', { name: 'MT1-INC-0002' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Report an incident' })).not.toBeInTheDocument();
  });

  it('is_not_found_for_who_may_neither_read_nor_report', async () => {
    const client = server(incident(), { reads: false, reports: false }).client;
    await renderApp({ path: LIST, apiClient: client });
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });

  it('sends_the_report_on_the_clock_of_the_uae_with_employers_and_no_names', async () => {
    const user = userEvent.setup();
    const { client, call } = server();
    await renderApp({ path: LIST, apiClient: client });
    const dialog = await fillReport(user);
    await user.click(within(dialog).getByRole('button', { name: 'Send report' }));
    await waitFor(() => {
      expect(sent(call)[0]).toMatchObject({
        body: {
          reportedKind: 'injury',
          occurredAt: '2027-03-04T05:30:00.000Z',
          summary: 'Cut a hand.',
          sharedSummary: 'A minor cut.',
          workStopped: true,
          injured: [{ employerOrgId: INCIDENT_CHOICES.companies[0]?.organisationId }],
        },
      });
    });
    expect(await screen.findByRole('heading', { name: 'MT1-INC-0002' })).toBeInTheDocument();
  });

  it('sends_nothing_until_what_is_needed_is_given', async () => {
    const user = userEvent.setup();
    const { client, call } = server();
    await renderApp({ path: LIST, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Report an incident' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Send report' }));
    expect(within(dialog).getAllByText('This is needed').length).toBeGreaterThan(0);
    expect(sent(call)).toHaveLength(0);
  });

  it('gives_who_may_only_report_the_number_of_what_was_sent', async () => {
    const user = userEvent.setup();
    await renderApp({ path: LIST, apiClient: server(incident(), { reads: false }).client });
    const dialog = await fillReport(user);
    expect(screen.queryByRole('list', { name: 'Incidents' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Send report' }));
    expect(await screen.findByRole('status')).toHaveTextContent('MT1-INC-0002');
  });

  it('says_in_words_why_a_report_was_refused', async () => {
    const user = userEvent.setup();
    const failure = apiError(422, 'PERSONAL_IDENTIFIER_IN_TEXT');
    await renderApp({ path: LIST, apiClient: server(incident(), { failure }).client });
    const dialog = await fillReport(user);
    await user.click(within(dialog).getByRole('button', { name: 'Send report' }));
    expect(
      await within(dialog).findByText(/Take the identity or passport number/),
    ).toBeInTheDocument();
  });
});

describe('one incident', () => {
  const open = (record: IncidentDetail, language: 'en' | 'ar' = 'en') =>
    renderApp({ path: `${LIST}/${record.id}`, apiClient: server(record).client, language });

  it('shows_the_account_and_each_injured_person_by_employer', async () => {
    await open(incident());
    expect(await screen.findByRole('heading', { name: 'MT1-INC-0002' })).toBeInTheDocument();
    expect(screen.getByText('A worker cut a hand on a steel offcut.')).toBeInTheDocument();
    expect(screen.getByText(/Person 1, employed by/)).toHaveTextContent('Main Contracting');
  });

  it('shows_another_company_the_shared_account_only', async () => {
    await open(incident({ summary: null, reportedBy: null, cases: [] }));
    expect(
      await screen.findByText('Your company sees the shared account of this incident.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('What happened')).not.toBeInTheDocument();
  });

  it('is_read_in_arabic', async () => {
    await open(incident(), 'ar');
    expect(await screen.findByText('المصابون')).toBeInTheDocument();
    expect(screen.getByText('B1 · البرج')).toBeInTheDocument();
  });
});
