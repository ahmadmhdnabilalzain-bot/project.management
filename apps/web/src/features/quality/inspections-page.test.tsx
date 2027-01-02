import {
  inspectionChoicesSchema,
  inspectionDetailSchema,
  type InspectionDetail,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../api/client';
import { ApiError } from '../../api/errors';
import { TEST_PROJECT } from '../../test/fake-api';
import { CHOICES, inspection, SEEN_BY, summary } from '../../test/fake-inspections';
import { renderApp } from '../../test/render-app';

const LIST = `/projects/${TEST_PROJECT.projectId}/quality`;

function server(record: InspectionDetail, rows = [summary(record)], canCreate = true) {
  const call = vi.fn((route: RouteContract, _options?: unknown) => {
    const answers: Readonly<Record<string, unknown>> = {
      listInspectionRequests: { items: rows, nextCursor: null },
      getInspectionChoices: canCreate
        ? CHOICES
        : { canCreate, disciplines: [], anyDiscipline: false, locations: [], workPackages: [] },
      getInspectionRequest: record,
    };
    return Promise.resolve({ status: 200, data: answers[route.operationId] ?? record });
  });
  return { client: { call } as unknown as ApiClient, call };
}

const sent = (call: ReturnType<typeof server>['call'], operation: string) =>
  call.mock.calls
    .filter(([route]) => route.operationId === operation)
    .map(([, options]) => options);

describe('the fake records', () => {
  it('are_what_the_contract_says', () => {
    for (const record of Object.values(SEEN_BY)) inspectionDetailSchema.strict().parse(record);
    inspectionChoicesSchema.strict().parse(CHOICES);
  });
});

describe('the inspection requests', () => {
  it('says_there_is_none_and_offers_a_new_one', async () => {
    await renderApp({ path: LIST, apiClient: server(inspection(), []).client });
    expect(await screen.findByText('No inspection requests')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'New request' })).toBeInTheDocument();
  });

  it('offers_no_new_request_where_the_server_says_so', async () => {
    await renderApp({ path: LIST, apiClient: server(inspection(), undefined, false).client });
    expect(await screen.findByRole('link', { name: 'MT1-WIR-ST-0012' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New request' })).not.toBeInTheDocument();
  });

  it('lists_place_company_and_state_in_arabic', async () => {
    await renderApp({ path: LIST, language: 'ar', apiClient: server(inspection()).client });
    expect(await screen.findByText('الطابق الخامس')).toBeInTheDocument();
    expect(screen.getByText('L05')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByText('الخليج للبناء')).toBeInTheDocument();
  });

  it('creates_a_draft_only_once_everything_needed_is_given', async () => {
    const user = userEvent.setup();
    const { client, call } = server(inspection({ status: 'draft' }), []);
    await renderApp({ path: LIST, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'New request' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    expect(sent(call, 'createInspectionRequest')).toHaveLength(0);
    const pick = async (label: string, index = 1) => {
      const select = within(dialog).getByLabelText(label);
      await user.selectOptions(select, within(select).getAllByRole('option')[index] ?? '');
    };
    await pick('Discipline', 2);
    await pick('Work package');
    await pick('Place');
    await user.type(within(dialog).getByLabelText('What is to be inspected, and why'), 'Pour.');
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    await waitFor(() => {
      expect(sent(call, 'createInspectionRequest')[0]).toMatchObject({
        body: { disciplineCode: 'MEP', noItpReason: 'Pour.', lang: 'en' },
      });
    });
  });
});

describe('the places a new request offers', () => {
  it('are_those_that_take_the_chosen_discipline', async () => {
    const user = userEvent.setup();
    const { client, call } = server(inspection({ status: 'draft' }), []);
    const [place] = CHOICES.locations;
    if (place === undefined) throw new Error('No place in the fake choices.');
    const narrowed = { ...place, id: '0190c7a1-0000-7000-8000-00000000e001', code: 'W9' };
    call.mockImplementation((route: RouteContract) =>
      Promise.resolve({
        status: 200,
        data:
          route.operationId === 'getInspectionChoices'
            ? { ...CHOICES, locations: [place, { ...narrowed, only: ['CIVIL'] }] }
            : { items: [], nextCursor: null },
      }),
    );
    await renderApp({ path: LIST, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'New request' }));
    const dialog = within(screen.getByRole('dialog'));
    const places = () => within(dialog.getByLabelText('Place')).getAllByRole('option');

    await user.selectOptions(dialog.getByLabelText('Discipline'), 'CIVIL');
    await user.selectOptions(dialog.getByLabelText('Place'), narrowed.id);
    await user.selectOptions(dialog.getByLabelText('Discipline'), 'MEP');

    // The place the new trade does not take is gone, and is no longer chosen.
    expect(places()).toHaveLength(2);
    expect(dialog.getByLabelText('Place')).toHaveValue('');
  });
});

describe('one inspection request', () => {
  const open = (record: InspectionDetail) => {
    const fake = server(record);
    return renderApp({ path: `${LIST}/inspections/${record.id}`, apiClient: fake.client }).then(
      () => fake,
    );
  };

  it('shows_the_client_the_status_and_nothing_to_do', async () => {
    await open(SEEN_BY.client);
    expect(await screen.findByText(/sees the status and the result/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Checklist' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument();
  });

  it('offers_the_contractor_only_what_the_server_names', async () => {
    await open(SEEN_BY.contractor);
    expect(await screen.findByRole('button', { name: 'Cancel request' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Record the result' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('saves_the_actions_and_then_the_decision_of_an_approval_with_comments', async () => {
    const user = userEvent.setup();
    const { call } = await open(SEEN_BY.consultant);
    await user.selectOptions(await screen.findByLabelText('Result'), 'approved_with_comments');
    await user.click(screen.getByRole('button', { name: 'Record result' }));
    expect(sent(call, 'putInspectionCommentActions')).toHaveLength(0);
    const form = screen.getByRole('heading', { name: 'Record the result' }).closest('section');
    const result = within(form ?? document.body);
    await user.type(result.getByLabelText('Comment'), 'Seal it.');
    await user.type(result.getByLabelText('Action 1'), 'Seal the joint');
    await user.type(result.getByLabelText('Due on'), '2027-02-01');
    await user.click(result.getByRole('button', { name: 'Record result' }));
    await waitFor(() => {
      expect(sent(call, 'decideWorkflowStep')[0]).toMatchObject({
        ifMatch: 1,
        body: { outcome: 'approved_with_comments', comment: 'Seal it.' },
      });
    });
    expect(sent(call, 'putInspectionCommentActions')[0]).toMatchObject({
      ifMatch: 4,
      body: { actions: [{ text: 'Seal the joint', dueOn: '2027-02-01', lang: 'en' }] },
    });
  });

  it('says_why_a_change_was_refused', async () => {
    const user = userEvent.setup();
    const { call } = await open(
      inspection({ status: 'submitted', actions: ['confirm', 'request'] }),
    );
    const confirm = await screen.findByRole('button', { name: 'Confirm this time' });
    call.mockImplementationOnce(() =>
      Promise.reject(
        new ApiError({
          code: 'CHECKLIST_INCOMPLETE',
          status: 422,
          operation: 'bookInspectionSlot',
          message: 'refused',
        }),
      ),
    );
    await user.click(confirm);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Answer every required checklist item and save your answers, then try again.',
    );
  });

  it('answers_a_proposed_time', async () => {
    const user = userEvent.setup();
    const { call } = await open(
      inspection({ status: 'submitted', actions: ['confirm', 'request'] }),
    );
    await user.click(await screen.findByRole('button', { name: 'Confirm this time' }));
    await waitFor(() => {
      expect(sent(call, 'bookInspectionSlot')[0]).toMatchObject({
        ifMatch: 4,
        body: { action: 'confirm' },
      });
    });
  });
});

describe('a main consultant that does not inspect', () => {
  it('reads_the_request_and_is_offered_nothing', async () => {
    const record = inspection({
      isInvolved: false,
      decisions: [
        {
          attemptNo: 1,
          outcome: 'approved',
          comment: 'Good.',
          at: '2027-01-05T05:30:00.000Z',
          agreedFor: '2027-01-05T05:00:00.000Z',
        },
      ],
    });
    await renderApp({ path: `${LIST}/inspections/${record.id}`, apiClient: server(record).client });
    expect(await screen.findByRole('heading', { name: 'Checklist' })).toBeInTheDocument();
    expect(screen.getByText(/Agreed for/)).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument();
  });
});

describe('the review points of the screens', () => {
  const open = async (record: InspectionDetail) => {
    const fake = server(record);
    await renderApp({ path: `${LIST}/inspections/${record.id}`, apiClient: fake.client });
    return fake;
  };

  it('tells_nobody_the_inspector_answered_nothing_before_a_result', async () => {
    await open(SEEN_BY.contractor);
    expect(await screen.findByRole('heading', { name: 'Checklist' })).toBeInTheDocument();
    expect(screen.queryByText('Inspector:')).not.toBeInTheDocument();
  });

  it('labels_the_reasons_and_says_what_happened_to_an_earlier_attempt', async () => {
    const [first, ...others] = inspection().checklist;
    await open(
      inspection({
        attemptNo: 2,
        checklist: [
          ...(first ? [{ ...first, requesterAnswer: 'na', requesterNaReason: 'No drawing.' }] : []),
          ...others,
        ] as InspectionDetail['checklist'],
        decisions: [
          {
            attemptNo: 1,
            outcome: 'returned',
            comment: 'Incomplete.',
            at: '2027-01-05T05:30:00.000Z',
            agreedFor: null,
          },
        ],
      }),
    );
    expect(await screen.findByText('Why it does not apply (contractor):')).toBeInTheDocument();
    expect(screen.getByText(/Sent back/)).toBeInTheDocument();
    expect(screen.queryByText('Send back as incomplete')).not.toBeInTheDocument();
  });

  it('records_no_result_over_answers_that_are_not_saved', async () => {
    const user = userEvent.setup();
    const { call } = await open(SEEN_BY.consultant);
    const [yes] = await screen.findAllByRole('radio', { name: 'Yes' });
    if (!yes) throw new Error('No answer to give.');
    await user.click(yes);
    await user.selectOptions(screen.getByLabelText('Result'), 'approved');
    await user.click(screen.getByRole('button', { name: 'Record result' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Save your checklist answers first.');
    expect(sent(call, 'decideWorkflowStep')).toHaveLength(0);
  });

  it('sends_emptied_notes_as_removed', async () => {
    const user = userEvent.setup();
    const { call } = await open(
      inspection({ status: 'draft', notes: 'Ring first.', actions: ['edit', 'move'] }),
    );
    await user.click(await screen.findByRole('button', { name: 'Change' }));
    const dialog = screen.getByRole('dialog');
    await user.clear(within(dialog).getByLabelText('Notes for the inspector'));
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    await waitFor(() => {
      expect(sent(call, 'editInspectionRequest')[0]).toMatchObject({ body: { notes: null } });
    });
  });
});

describe('a person the server refuses', () => {
  const refused = (status: number) => {
    const error = new ApiError({
      code: status === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
      message: 'refused',
      operation: 'getInspectionRequest',
      status,
    });
    return { call: vi.fn(() => Promise.reject(error)) } as unknown as ApiClient;
  };

  it.each([
    ['the register', 404, LIST],
    ['the register', 403, LIST],
    ['a record', 404, `${LIST}/inspections/019b0000-0000-7000-8000-000000000001`],
    ['a record', 403, `${LIST}/inspections/019b0000-0000-7000-8000-000000000001`],
  ])('is_told_%s_is_not_found_on_%d', async (_page, status, path) => {
    await renderApp({ path, apiClient: refused(status) });

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('the tab of a refused page', () => {
  it.each([
    ['the register', LIST],
    ['a record', `${LIST}/inspections/019b0000-0000-7000-8000-000000000001`],
  ])('stays_not_found_on_%s_after_the_language_changes', async (_page, path) => {
    await renderApp({
      path,
      apiClient: {
        call: vi.fn(() =>
          Promise.reject(
            new ApiError({ code: 'NOT_FOUND', message: 'refused', operation: 'x', status: 404 }),
          ),
        ),
      } as unknown as ApiClient,
    });
    await screen.findByRole('heading', { name: 'Page not found' });

    await userEvent.click(screen.getByRole('button', { name: 'Switch language to العربية' }));

    await waitFor(() => {
      expect(document.title).toContain('الصفحة غير موجودة');
    });
  });
});
