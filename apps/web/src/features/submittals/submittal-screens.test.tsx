import {
  createSubmittalRoute,
  decideWorkflowStepRoute,
  listSubmittalsRoute,
  submitSubmittalRoute,
  updateSubmittalRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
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
    expect(sent(listSubmittalsRoute).at(-1)?.query?.['filter[waitingOn]']).toBeUndefined();
  });

  it('offers_a_new_submittal_only_to_those_who_may_create_one', async () => {
    await open(REGISTER, {}, ['submittal:view']);
    await screen.findByText('Nothing is waiting for your company');
    expect(screen.queryByRole('button', { name: 'New submittal' })).not.toBeInTheDocument();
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

describe('one submittal', () => {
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
      code: 'SUBMITTAL_INCOMPLETE',
      status: 422,
      operation: submitSubmittalRoute.operationId,
      message: 'incomplete',
      problem: {
        type: 'about:blank',
        title: 'Incomplete',
        status: 422,
        code: 'SUBMITTAL_INCOMPLETE',
        requestId: 'req-test',
        errors: [
          { path: 'specSection', message: 'required' },
          { path: 'files', message: 'required' },
        ],
      },
    });
    await open(RECORD, { records: [DRAFT], refuseChanges: failure });
    await userEvent.click(await screen.findByRole('button', { name: 'Submit' }));
    const dialog = screen.getByRole('dialog', { name: 'Submit' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));
    const items = await within(dialog).findAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual(['Specification section', 'Files']);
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

  it('records_a_decision_and_does_not_offer_a_code_that_needs_a_comment', async () => {
    const { sent } = await open(RECORD, { records: [DECIDABLE] });
    const record = await screen.findByRole('button', { name: 'Record decision' });
    expect(record).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'C · Revise and resubmit' })).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: 'A · Approved' }));
    await userEvent.click(record);
    const dialog = screen.getByRole('dialog', { name: 'Record decision' });
    expect(dialog).toHaveTextContent('A · Approved');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    await waitFor(() => {
      expect(sent(decideWorkflowStepRoute)).toHaveLength(1);
    });
    expect(sent(decideWorkflowStepRoute)[0]).toMatchObject({
      body: { outcome: 'approved' },
      ifMatch: 3,
    });
  });

  it('shows_not_found_for_a_hidden_record', async () => {
    await open(`${REGISTER}/0190c7a1-0000-7000-8000-00000000dead`, {
      refuseChanges: refusal(404, 'NOT_FOUND', 'getSubmittal'),
    });
    expect(await screen.findByRole('heading', { name: /not found/i })).toBeInTheDocument();
  });
});
