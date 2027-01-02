import { readPrecheckRoute } from '@pm/contracts';
import {
  createSubmittalRoute,
  decideWorkflowStepRoute,
  listSubmittalsRoute,
  submitSubmittalRoute,
  updateSubmittalRoute,
  type RouteContract,
} from '@pm/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/errors';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import {
  fakeSubmittals,
  reviewStep,
  submittal,
  type FakeSubmittals,
} from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';

// The viewer draws on a canvas with a worker; these tests are about everything round it.
vi.mock('../document-control/sheet-viewer', () => ({ SheetViewer: () => null }));

const REGISTER = `/projects/${TEST_PROJECT.projectId}/document-control/submittals`;
const RECORD = `${REGISTER}/${submittal().id}`;
const PERMISSIONS = ['submittal:view', 'submittal:create'];

async function open(path: string, server: FakeSubmittals = {}, permissions = PERMISSIONS) {
  const submittals = fakeSubmittals(server);
  const app = await renderApp({ path, permissions, apiClient: submittals.client });
  const sent = (route: RouteContract) =>
    submittals.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

const DRAFT = submittal({
  ref: null,
  state: 'draft',
  reviewSteps: [],
  actions: ['edit', 'submit'],
});

const DECIDABLE = submittal({
  reviewSteps: [
    reviewStep({
      choices: [
        { outcome: 'approved', outcomeCode: 'A', commentRequired: false },
        { outcome: 'revise_and_resubmit', outcomeCode: 'C', commentRequired: true },
      ],
    }),
  ],
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('submittal register', () => {
  it('opens_on_what_waits_for_the_callers_company', async () => {
    const { sent } = await open(REGISTER);
    expect(await screen.findByText('Nothing is waiting for your company')).toBeInTheDocument();
    expect(sent(listSubmittalsRoute).at(-1)?.query).toMatchObject({ 'filter[waitingOn]': 'me' });
    expect(screen.getByRole('link', { name: 'Waiting for us' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('shows_all_with_who_holds_each_one', async () => {
    const { sent } = await open(REGISTER);
    await userEvent.click(await screen.findByRole('button', { name: 'Show all submittals' }));
    const table = await screen.findByRole('table', { name: 'Submittal register' });
    const row = await within(table).findByRole('row', { name: /MT-MAS-AR-014/ });
    expect(row).toHaveTextContent('Porcelain floor tile');
    expect(row).toHaveTextContent('In review');
    expect(row).toHaveTextContent('Gulf Design');
    // Nothing is lost where a column hides: the title's cell says kind and holder too, and the
    // date of the last change keeps its column for wide screens.
    const titleCell = within(row).getAllByRole('cell')[1];
    expect(titleCell).toHaveTextContent(/Material/);
    expect(titleCell).toHaveTextContent('Gulf Design');
    expect(within(table).getByRole('columnheader', { name: 'Updated' })).toBeInTheDocument();
    expect(sent(listSubmittalsRoute).at(-1)?.query?.['filter[waitingOn]']).toBeUndefined();
  });

  it('offers_a_new_submittal_only_to_those_who_may_create_one', async () => {
    await open(REGISTER, {}, ['submittal:view']);
    await screen.findByRole('table', { name: 'Submittal register' });
    expect(screen.queryByRole('button', { name: 'New submittal' })).not.toBeInTheDocument();
  });

  it('offers_no_new_submittal_at_a_stage_that_takes_none_and_says_who_moves_it', async () => {
    const stage = {
      stage: 'design',
      earlyWorks: false,
      mayOpen: false,
      mayMarkEarlyWorks: false,
      submissionsOpen: false,
    } as const;
    await open(REGISTER, { stage }, [...PERMISSIONS, 'project_stage:view']);

    const notice = await screen.findByText(/Submittals open when the project is awarded/);
    expect(notice).toHaveTextContent('The project is at the design stage');
    expect(notice).toHaveTextContent(/client’s representative/);
    expect(screen.queryByRole('button', { name: 'New submittal' })).not.toBeInTheDocument();
  });

  it('offers_a_new_submittal_at_a_stage_that_takes_them', async () => {
    await open(REGISTER, {}, [...PERMISSIONS, 'project_stage:view']);

    expect(await screen.findByRole('button', { name: 'New submittal' })).toBeInTheDocument();
    expect(screen.queryByText(/Submittals open when/)).not.toBeInTheDocument();
  });

  it('opens_on_the_whole_register_for_a_company_that_only_reads', async () => {
    await open(REGISTER, {}, ['submittal:view']);
    const table = await screen.findByRole('table', { name: 'Submittal register' });
    expect(await within(table).findByRole('row', { name: /MT-MAS-AR-014/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All' })).toHaveAttribute('aria-current', 'page');

    // The queue stays one click away, and is not left again by itself.
    await userEvent.click(screen.getByRole('link', { name: 'Waiting for us' }));
    expect(await screen.findByText('Nothing is waiting for your company')).toBeInTheDocument();
  });

  it('asks_for_a_title_before_it_sends_a_new_draft', async () => {
    const { sent } = await open(REGISTER);
    await userEvent.click(await screen.findByRole('button', { name: 'New submittal' }));
    const dialog = screen.getByRole('dialog', { name: 'New submittal' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(dialog).toHaveTextContent('Give a title in English or Arabic.');
    expect(sent(createSubmittalRoute)).toHaveLength(0);

    await userEvent.type(within(dialog).getByLabelText('Title in English'), 'Door ironmongery');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent(createSubmittalRoute)).toHaveLength(1);
    });
    expect(sent(createSubmittalRoute)[0]?.body).toEqual({
      kind: 'mas',
      titleEn: 'Door ironmongery',
    });
    expect(sent(createSubmittalRoute)[0]?.idempotencyKey).toBeTruthy();
  });
});

describe('the date a review is due', () => {
  // The fake clock stands still at a moment that is already the next day in the UAE.
  const inDays = (days: number) =>
    new Date(Date.now() + (days * 24 + 4) * 3_600_000).toISOString().slice(0, 10);

  it.each([
    [3, '3 days left'],
    [0, 'Due today'],
    [-2, 'Late by 2 days'],
  ])('says_how_long_is_left_when_it_is_%s_days_away', async (days, words) => {
    await open(`${REGISTER}?view=all`, {
      records: [submittal({ reviewDueOn: inDays(days) })],
    });
    const table = await screen.findByRole('table', { name: 'Submittal register' });
    const row = await within(table).findByRole('row', { name: /MT-MAS-AR-014/ });
    expect(row).toHaveTextContent(words);
  });

  it('says_it_on_the_record_too', async () => {
    await open(RECORD, { records: [submittal({ reviewDueOn: inDays(5) })] });
    expect(await screen.findByText('5 days left')).toBeInTheDocument();
    expect(screen.getByText(/^Review due /)).toBeInTheDocument();
  });

  const OWN_CHECK = submittal({
    reviewSteps: [reviewStep({ stepKey: 'contractorCheck', dueAt: '2026-01-01T06:00:00.000Z' })],
  });

  it('says_the_contractor_has_it_and_gives_no_date_while_it_checks_its_own', async () => {
    await open(`${REGISTER}?view=all`, { records: [OWN_CHECK] });
    const table = await screen.findByRole('table', { name: 'Submittal register' });
    const row = await within(table).findByRole('row', { name: /MT-MAS-AR-014/ });
    expect(row).toHaveTextContent('With the contractor for its own check');
    expect(row).not.toHaveTextContent(/late/i);
  });

  it('says_so_on_the_record_and_never_calls_it_late', async () => {
    await open(RECORD, { records: [OWN_CHECK] });
    const card = await screen.findByRole('region', { name: 'Dates' });
    expect(card).toHaveTextContent('With the contractor for its own check');
    expect(screen.queryByText(/late by/i)).not.toBeInTheDocument();
  });

  it('lists_the_most_overdue_first_once_every_page_is_read', async () => {
    const late = (ref: string, serial: string, reviewDueOn: string) =>
      submittal({ id: `0190c7a1-0000-7000-8000-00000000${serial}`, ref, reviewDueOn });
    await open(`${REGISTER}?view=late`, {
      records: [late('LATE-NEW', '1001', '2025-12-20'), late('LATE-OLD', '1002', '2025-11-02')],
      pageSize: 1,
    });
    const table = await screen.findByRole('table', { name: 'Submittal register' });
    await within(table).findByRole('row', { name: /LATE-OLD/ });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => /LATE-(?:OLD|NEW)/.exec(row.textContent)?.[0])).toEqual([
      'LATE-OLD',
      'LATE-NEW',
    ]);
  });

  it('puts_the_dates_in_one_place_with_how_long_the_review_took', async () => {
    const record = submittal({
      state: 'returned',
      outcome: 'revise_and_resubmit',
      outcomeCode: 'C',
      reviewSteps: [
        reviewStep({ status: 'decided', decidedAt: '2026-12-15T21:00:00.000Z', choices: [] }),
      ],
    });
    const revisions = record.revisions.map((revision) => ({
      ...revision,
      state: 'returned' as const,
      outcome: 'revise_and_resubmit' as const,
      outcomeCode: 'C',
      submittedAt: '2026-12-12T06:00:00.000Z',
      reviewDueOn: '2026-12-26',
      resubmissionDueOn: '2026-12-22',
    }));
    await open(RECORD, { records: [{ ...record, revisions }] });
    const card = await screen.findByRole('region', { name: 'Dates' });
    // Nine in the evening of the 15th in UTC is already the 16th in the UAE.
    for (const words of [
      '12 Dec 2026',
      '26 Dec 2026',
      '16 Dec 2026',
      'after 4 days',
      '22 Dec 2026',
    ]) {
      expect(card).toHaveTextContent(words);
    }
  });

  it('asks_the_server_for_the_late_ones', async () => {
    const { sent } = await open(REGISTER);
    await userEvent.click(await screen.findByRole('link', { name: 'Late' }));
    expect(await screen.findByText('No review is late')).toBeInTheDocument();
    expect(sent(listSubmittalsRoute).at(-1)?.query).toMatchObject({ 'filter[review]': 'late' });
  });
});

describe('one submittal', () => {
  it('says_that_the_checks_could_not_be_read_also_to_who_cannot_run_them', async () => {
    const operation = readPrecheckRoute.operationId;
    await open(RECORD, { failOnce: { [operation]: [refusal(403, 'FORBIDDEN', operation)] } });

    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    });
  });

  it('reads_the_checks_again_after_a_run_rather_than_keeping_its_answer', async () => {
    const { sent } = await open(RECORD, { records: [DRAFT] });
    await userEvent.click(await screen.findByRole('button', { name: 'Check files' }));

    await waitFor(() => {
      expect(sent(readPrecheckRoute)).toHaveLength(2);
    });
  });

  it('offers_only_what_the_server_lists', async () => {
    await open(RECORD);
    await screen.findByRole('heading', { level: 1, name: 'Porcelain floor tile' });
    for (const name of ['Submit', 'Edit', 'Recall', 'Withdraw']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('submits_against_the_version_read_and_keeps_the_key_when_asked_again', async () => {
    const failure = new ApiError({
      code: 'API_TIMEOUT',
      operation: submitSubmittalRoute.operationId,
      message: 'timed out',
    });
    const { sent } = await open(RECORD, { records: [DRAFT], refuseChanges: failure });
    await userEvent.click(await screen.findByRole('button', { name: 'Submit' }));
    const dialog = screen.getByRole('dialog', { name: 'Submit' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));
    await within(dialog).findByRole('alert');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));
    await waitFor(() => {
      expect(sent(submitSubmittalRoute)).toHaveLength(2);
    });
    const [first, second] = sent(submitSubmittalRoute);
    expect(first?.ifMatch).toBe(DRAFT.rowVersion);
    expect(second?.idempotencyKey).toBe(first?.idempotencyKey);
  });

  it('lists_what_an_incomplete_draft_still_needs', async () => {
    const failure = new ApiError({
      code: 'VALIDATION_FAILED',
      status: 400,
      operation: submitSubmittalRoute.operationId,
      message: 'incomplete',
      problem: {
        type: 'about:blank',
        title: 'Incomplete',
        status: 400,
        code: 'VALIDATION_FAILED',
        requestId: 'req-test',
        errors: [
          { path: 'title', message: 'required' },
          { path: 'wbsNodeId', message: 'required' },
          { path: 'activityNodeId', message: 'required' },
          { path: 'files.primary', message: 'required' },
          { path: 'files.0190c7a1-0000-7000-8000-00000000a009', message: 'required' },
        ],
      },
    });
    await open(RECORD, { records: [DRAFT], refuseChanges: failure });
    await userEvent.click(await screen.findByRole('button', { name: 'Submit' }));
    const dialog = screen.getByRole('dialog', { name: 'Submit' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));
    const items = await within(dialog).findAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Title',
      'Work package',
      'Activity',
      'File: Drawing',
      'A file that has no role yet',
    ]);
  });

  it('sends_only_the_fields_that_changed_and_clears_an_emptied_one', async () => {
    const { sent } = await open(RECORD, { records: [DRAFT] });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit' });
    await userEvent.clear(within(dialog).getByLabelText('Specification section'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent(updateSubmittalRoute)).toHaveLength(1);
    });
    expect(sent(updateSubmittalRoute)[0]).toMatchObject({
      body: { specSection: null },
      ifMatch: DRAFT.rowVersion,
    });
  });

  async function decide(radio: string, reason?: string) {
    await userEvent.click(await screen.findByRole('radio', { name: radio }));
    if (reason !== undefined) await userEvent.type(screen.getByRole('textbox'), reason);
    await userEvent.click(screen.getByRole('button', { name: 'Record decision' }));
  }
  const confirm = () =>
    userEvent.click(
      within(screen.getByRole('dialog', { name: 'Record decision' })).getByRole('button', {
        name: 'Record decision',
      }),
    );

  it('records_a_decision_without_a_comment_where_none_is_needed', async () => {
    const { sent } = await open(RECORD, { records: [DECIDABLE] });
    expect(await screen.findByRole('button', { name: 'Record decision' })).toBeDisabled();
    await decide('A · Approved');
    await confirm();
    await waitFor(() => {
      expect(sent(decideWorkflowStepRoute)).toHaveLength(1);
    });
    expect(sent(decideWorkflowStepRoute)[0]?.body).toEqual({ outcome: 'approved' });
    expect(sent(decideWorkflowStepRoute)[0]?.ifMatch).toBe(3);
  });

  it('asks_for_the_reason_before_a_code_that_needs_one', async () => {
    const { sent } = await open(RECORD, { records: [DECIDABLE] });
    await decide('C · Revise and resubmit', '   ');
    expect(screen.getByText('Write the reason for this decision.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Record decision' })).not.toBeInTheDocument();
    expect(sent(decideWorkflowStepRoute)).toHaveLength(0);
  });

  it('keeps_the_reason_when_the_request_fails_and_sends_it_again', async () => {
    const server: FakeSubmittals = {
      records: [DECIDABLE],
      refuseChanges: refusal(503, 'SERVICE_UNAVAILABLE', 'decideWorkflowStep'),
    };
    const { sent } = await open(RECORD, server);
    await decide('C · Revise and resubmit', 'Grout colour is missing.');
    await confirm();
    expect(await screen.findByText('We could not confirm it')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('textbox')).toHaveValue('Grout colour is missing.');

    delete server.refuseChanges;
    await userEvent.click(screen.getByRole('button', { name: 'Record decision' }));
    await confirm();
    await waitFor(() => {
      expect(sent(decideWorkflowStepRoute)).toHaveLength(2);
    });
    expect(sent(decideWorkflowStepRoute)[1]?.body).toEqual({
      outcome: 'revise_and_resubmit',
      comment: 'Grout colour is missing.',
      resubmissionDueOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as string,
    });
    // The same operation asked again keeps its key.
    expect(sent(decideWorkflowStepRoute)[1]?.idempotencyKey).toBe(
      sent(decideWorkflowStepRoute)[0]?.idempotencyKey,
    );
  });

  it('offers_the_date_the_server_proposes', async () => {
    await open(RECORD, {
      records: [{ ...DECIDABLE, proposedResubmissionOn: '2027-01-04' }],
    });
    await userEvent.click(await screen.findByRole('radio', { name: 'C · Revise and resubmit' }));
    expect(screen.getByLabelText(/^Send again by/)).toHaveValue('2027-01-04');
  });

  it('keeps_the_date_the_other_review_named_although_it_has_passed', async () => {
    const { sent } = await open(RECORD, {
      records: [{ ...DECIDABLE, proposedResubmissionOn: '2026-01-05' }],
    });
    await userEvent.click(await screen.findByRole('radio', { name: 'C · Revise and resubmit' }));
    expect(screen.getByLabelText(/^Send again by/)).toHaveAttribute('min', '2026-01-05');
    await userEvent.type(screen.getByRole('textbox'), 'Grout colour is missing.');
    await userEvent.click(screen.getByRole('button', { name: 'Record decision' }));
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Record decision' })).getByRole('button', {
        name: 'Record decision',
      }),
    );

    await waitFor(() => {
      expect(sent(decideWorkflowStepRoute)[0]?.body).toMatchObject({
        resubmissionDueOn: '2026-01-05',
      });
    });
  });

  it('refuses_a_date_more_than_180_days_ahead_before_it_is_sent', async () => {
    const { sent } = await open(RECORD, { records: [DECIDABLE] });
    await userEvent.click(await screen.findByRole('radio', { name: 'C · Revise and resubmit' }));
    fireEvent.change(screen.getByLabelText(/^Send again by/), {
      target: { value: '2062-01-05' },
    });
    await userEvent.type(screen.getByRole('textbox'), 'Grout colour is missing.');
    await userEvent.click(screen.getByRole('button', { name: 'Record decision' }));
    expect(screen.getByText('Choose a date within 180 days.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sent(decideWorkflowStepRoute)).toHaveLength(0);
  });

  it('names_the_next_working_day_when_the_chosen_date_is_a_day_off', async () => {
    const dayOff = new ApiError({
      code: 'VALIDATION_FAILED',
      status: 422,
      operation: 'decideWorkflowStep',
      requestId: 'req-test',
      message: 'Refused.',
      problem: {
        type: 'about:blank',
        title: 'Validation failed',
        status: 422,
        code: 'VALIDATION_FAILED',
        requestId: 'req-test',
        errors: [{ path: 'resubmissionDueOn', message: 'DAY_OFF:2027-01-04' }],
      },
    });
    await open(RECORD, { records: [DECIDABLE], refuseChanges: dayOff });
    await decide('C · Revise and resubmit', 'Grout colour is missing.');
    await confirm();
    expect(
      await screen.findByText('That is a day off. The next working day is 4 Jan 2027.'),
    ).toBeInTheDocument();
  });

  it('shows_why_a_record_came_back_without_opening_anything', async () => {
    const returned = submittal({
      reviewSteps: [
        reviewStep({
          status: 'decided',
          outcome: 'revise_and_resubmit',
          comment: 'Show the laps.',
        }),
      ],
    });
    await open(RECORD, { records: [returned] });
    expect(await screen.findByText('Show the laps.')).toBeVisible();
    expect(screen.getByText('Gulf Design · Revise and resubmit')).toBeInTheDocument();
  });

  it.each([
    ['sent', submittal(), 'Submitted by'],
    ['still a draft', DRAFT, 'Prepared by'],
  ])('names_the_company_behind_a_record_%s_and_not_as_its_holder', async (_, record, term) => {
    await open(RECORD, { records: [record] });
    expect((await screen.findByText(term)).nextElementSibling).toHaveTextContent('Gulf Build');
    expect(screen.queryByText('Held by')).not.toBeInTheDocument();
  });

  it('shows_not_found_for_a_hidden_record', async () => {
    await open(`${REGISTER}/0190c7a1-0000-7000-8000-00000000dead`, {
      refuseChanges: refusal(404, 'NOT_FOUND', 'getSubmittal'),
    });
    expect(await screen.findByRole('heading', { name: /not found/i })).toBeInTheDocument();
  });
});
