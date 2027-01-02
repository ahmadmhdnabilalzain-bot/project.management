import {
  permitChoicesSchema,
  permitDetailSchema,
  type PermitDetail,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../api/client';
import { ApiError } from '../../api/errors';
import { TEST_PROJECT } from '../../test/fake-api';
import { PERMIT_CHOICES, permit, permitRow } from '../../test/fake-permits';
import { renderApp } from '../../test/render-app';

const LIST = `/projects/${TEST_PROJECT.projectId}/permits`;

function server(record: PermitDetail, rows = [permitRow(record)], canCreate = true) {
  const call = vi.fn((route: RouteContract, _options?: unknown) => {
    const answers: Readonly<Record<string, unknown>> = {
      listAttachments: { items: [], nextCursor: null },
      listPermits: { items: rows, nextCursor: null },
      getPermitChoices: canCreate ? PERMIT_CHOICES : { canCreate, locations: [], workPackages: [] },
    };
    return Promise.resolve({ status: 200, data: answers[route.operationId] ?? record });
  });
  return { client: { call } as unknown as ApiClient, call };
}

const sent = (call: ReturnType<typeof server>['call'], operation: string) =>
  call.mock.calls
    .filter(([route]) => route.operationId === operation)
    .map(([, options]) => options);

const open = (record: PermitDetail, client = server(record).client, language: 'en' | 'ar' = 'en') =>
  renderApp({ path: `${LIST}/${record.id}`, apiClient: client, language });

it('the_fake_records_are_what_the_contract_says', () => {
  permitDetailSchema.strict().parse(permit());
  permitChoicesSchema.strict().parse(PERMIT_CHOICES);
});

describe('the permits', () => {
  it('says_there_is_none_and_offers_a_new_one', async () => {
    await renderApp({ path: LIST, apiClient: server(permit(), []).client });
    expect(await screen.findByText('No permits')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'New permit' })).toBeInTheDocument();
  });

  it('offers_no_new_permit_where_the_server_says_so', async () => {
    await renderApp({ path: LIST, apiClient: server(permit(), undefined, false).client });
    expect(await screen.findByRole('link', { name: 'MT1-PTW-0004' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New permit' })).not.toBeInTheDocument();
  });

  it('creates_a_draft_on_the_clock_of_the_uae_once_everything_is_given', async () => {
    const user = userEvent.setup();
    const { client, call } = server(permit({ status: 'requested' }), []);
    await renderApp({ path: LIST, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'New permit' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    expect(sent(call, 'createPermit')).toHaveLength(0);
    const pick = async (label: string) => {
      const select = within(dialog).getByLabelText(label);
      await user.selectOptions(select, within(select).getAllByRole('option')[1] ?? '');
    };
    await pick('Kind of work');
    await pick('Place');
    await pick('Work package');
    await user.type(within(dialog).getByLabelText('The work'), 'Weld the rail.');
    await user.type(within(dialog).getByLabelText('Day'), '2027-03-04');
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    await waitFor(() => {
      expect(sent(call, 'createPermit')[0]).toMatchObject({
        body: {
          type: 'hot_works',
          validFrom: '2027-03-04T03:00:00.000Z',
          validTo: '2027-03-04T13:00:00.000Z',
        },
      });
    });
  });
});

describe('one permit', () => {
  it('lists_a_person_on_the_team_of_a_draft_by_sending_the_whole_list', async () => {
    const user = userEvent.setup();
    const record = permit({ status: 'requested', usableNow: false, actions: ['edit', 'submit'] });
    const { client, call } = server(record);
    await open(record, client);
    const person = await screen.findByLabelText('Person');
    await waitFor(() => {
      expect(within(person).getByRole('option', { name: 'Sara Welder' })).toBeInTheDocument();
    });
    await user.selectOptions(person, 'Sara Welder');
    await user.selectOptions(screen.getByLabelText('Part in the work'), 'Fire watch');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => {
      expect(sent(call, 'putPermitTeam')[0]).toMatchObject({
        ifMatch: 7,
        body: {
          members: [{ role: 'fire_watch', userId: PERMIT_CHOICES.people[0]?.userId }],
        },
      });
    });
  });

  it('records_the_confirmation_its_kind_of_work_needs', async () => {
    const user = userEvent.setup();
    // Stopped and no draft: the restart asks for the area to be confirmed again.
    const record = permit({ status: 'suspended', usableNow: false, actions: ['record'] });
    const { client, call } = server(record);
    await open(record, client);
    await user.click(await screen.findByRole('button', { name: 'Confirm the area is cleared' }));
    await waitFor(() => {
      expect(sent(call, 'addPermitReading')[0]).toMatchObject({
        body: { kind: 'hot_work_area_cleared' },
      });
    });
  });

  it('lets_the_documents_be_opened_but_not_changed_once_in_use', async () => {
    const record = permit({ files: { rams: '0190c7a1-0000-7000-8000-00000000d050' } });
    const { client, call } = server(record);
    const answer = call.getMockImplementation();
    const file = {
      id: '0190c7a1-0000-7000-8000-00000000d050',
      filename: 'method.pdf',
      status: 'clean',
    };
    call.mockImplementation((route, options) =>
      route.operationId === 'listAttachments'
        ? Promise.resolve({ status: 200, data: { items: [file], nextCursor: null } })
        : (answer?.(route, options) ?? Promise.reject(new Error('no answer'))),
    );
    await open(record, client);
    const button = await screen.findByRole('button', { name: 'Open method.pdf' });
    const row = within(button.closest('li') ?? document.body);
    expect(row.getByText('Method statement and risk assessment')).toBeInTheDocument();
    expect(screen.queryByLabelText('Use method.pdf as')).not.toBeInTheDocument();
  });

  it('offers_no_change_of_a_permit_that_is_in_use', async () => {
    await open(permit());
    expect(await screen.findByText('Nobody is listed yet.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Person')).not.toBeInTheDocument();
    expect(screen.queryByText('Add a file')).not.toBeInTheDocument();
  });

  it('says_work_may_be_done_and_offers_only_what_the_server_lists', async () => {
    await open(permit());
    expect(await screen.findByText('Work may be done under this permit now.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop work' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close permit' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lift the stop' })).not.toBeInTheDocument();
  });

  it('stops_the_work_only_with_a_reason_at_the_version_seen', async () => {
    const user = userEvent.setup();
    const record = permit();
    const { client, call } = server(record);
    await open(record, client);
    await user.click(await screen.findByRole('button', { name: 'Stop work' }));
    const dialog = screen.getByRole('dialog');
    const stop = within(dialog).getByRole('button', { name: 'Stop work' });
    expect(stop).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Why the work must stop'), 'No fire watch.');
    await user.click(stop);
    await waitFor(() => {
      expect(sent(call, 'suspendPermit')[0]).toMatchObject({
        ifMatch: 7,
        body: { reason: 'No fire watch.' },
      });
    });
  });

  it('is_not_closed_before_the_place_is_confirmed_safe', async () => {
    const user = userEvent.setup();
    const record = permit();
    const { client, call } = server(record);
    await open(record, client);
    await user.click(await screen.findByRole('button', { name: 'Close permit' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('How the place is handed back'), 'Swept.');
    const close = within(dialog).getByRole('button', { name: 'Close permit' });
    expect(close).toBeDisabled();
    await user.click(within(dialog).getByRole('checkbox'));
    await user.click(close);
    await waitFor(() => {
      expect(sent(call, 'closePermit')[0]).toMatchObject({
        body: { handbackNote: 'Swept.', siteLeftSafe: true },
      });
    });
  });

  it('issues_through_the_approval_step_at_the_version_of_the_step', async () => {
    const user = userEvent.setup();
    const record = permit({
      status: 'pending_checks',
      usableNow: false,
      actions: [],
      openStep: { stepId: '0190c7a1-0000-7000-8000-00000000d099', stepKey: 'issue', rowVersion: 2 },
    });
    const { client, call } = server(record);
    await open(record, client);
    await user.click(await screen.findByRole('button', { name: 'Issue' }));
    await waitFor(() => {
      expect(sent(call, 'decideWorkflowStep')[0]).toMatchObject({
        ifMatch: 2,
        body: { outcome: 'approved' },
      });
    });
  });

  it('shows_another_contractor_only_what_its_safety_needs', async () => {
    await open(
      permit({ limited: true, actions: ['suspend'], description: null, history: [], checks: [] }),
    );
    expect(await screen.findByText(/Your company sees what its safety needs/)).toBeInTheDocument();
    expect(screen.queryByText('History')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop work' })).toBeInTheDocument();
  });

  it('says_why_a_change_was_refused', async () => {
    const user = userEvent.setup();
    const record = permit({ status: 'suspended', usableNow: false, actions: ['lift'] });
    const { client, call } = server(record);
    const answer = call.getMockImplementation();
    call.mockImplementation((route, options) =>
      route.operationId === 'liftPermitSuspension'
        ? Promise.reject(
            new ApiError({
              status: 422,
              code: 'PTW_STOP_STANDS',
              message: 'refused',
              operation: 'liftPermitSuspension',
            }),
          )
        : (answer?.(route, options) ?? Promise.reject(new Error('no answer'))),
    );
    await open(record, client);
    await user.click(await screen.findByRole('button', { name: 'Lift the stop' }));
    expect(await screen.findByText('A stop stands on this kind of work here.')).toBeInTheDocument();
  });

  it('reads_in_arabic', async () => {
    await open(permit(), server(permit()).client, 'ar');
    expect(await screen.findByText('الخليج للبناء')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إيقاف العمل' })).toBeInTheDocument();
  });
});
