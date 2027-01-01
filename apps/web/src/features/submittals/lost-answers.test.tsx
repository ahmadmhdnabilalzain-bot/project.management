import {
  decideWorkflowStepRoute,
  submitSubmittalRoute,
  updateSubmittalRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/errors';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import {
  fakeSubmittals,
  reviewStep,
  submittal,
  type FakeSubmittals,
} from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';

vi.mock('../document-control/sheet-viewer', () => ({ SheetViewer: () => null }));

const RECORD = `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${submittal().id}`;
const DRAFT = submittal({
  state: 'draft',
  ref: null,
  reviewSteps: [],
  actions: ['edit', 'submit'],
});
const DECIDABLE = submittal({
  reviewSteps: [
    reviewStep({
      choices: [{ outcome: 'revise_and_resubmit', outcomeCode: 'C', commentRequired: true }],
    }),
  ],
});

const lost = (route: RouteContract) =>
  new ApiError({ code: 'API_NETWORK_ERROR', operation: route.operationId, message: 'lost' });

async function open(server: FakeSubmittals) {
  const submittals = fakeSubmittals(server);
  const app = await renderApp({
    path: RECORD,
    permissions: ['submittal:view'],
    apiClient: submittals.client,
  });
  const sent = (route: RouteContract) =>
    submittals.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

async function ask(name: string) {
  await userEvent.click(await screen.findByRole('button', { name }));
  const dialog = screen.getByRole('dialog', { name });
  const confirm = () => userEvent.click(within(dialog).getByRole('button', { name }));
  return { dialog, confirm };
}

describe('what a person is told when a change fails', () => {
  it.each([
    ['the connection dropped', lost(submitSubmittalRoute)],
    ['the server failed', refusal(503, 'SERVICE_UNAVAILABLE', 'submitSubmittal')],
  ])('does_not_claim_that_nothing_was_done_when_%s', async (_, error) => {
    await open({ records: [DRAFT], failOnce: { submitSubmittal: [error] } });
    const { dialog, confirm } = await ask('Submit');
    await confirm();
    expect(await within(dialog).findByText('We could not confirm it')).toBeVisible();
    expect(dialog).toHaveTextContent('Check the record before you try again.');
    expect(dialog).not.toHaveTextContent('That was not done');
  });

  it('says_a_refusal_was_not_done_and_never_that_a_page_could_not_be_shown', async () => {
    await open({
      records: [DRAFT],
      failOnce: { submitSubmittal: [refusal(422, 'RECORD_STATE_INVALID', 'submitSubmittal')] },
    });
    const { dialog, confirm } = await ask('Submit');
    await confirm();
    expect(await within(dialog).findByText('That was not done')).toBeVisible();
    expect(dialog).not.toHaveTextContent('could not be shown');
  });
});

describe('trying a lost submit again', () => {
  it('replays_the_same_key_and_version_although_the_record_was_read_again', async () => {
    const server: FakeSubmittals = {
      records: [DRAFT],
      failOnce: { submitSubmittal: [lost(submitSubmittalRoute)] },
    };
    const { sent } = await open(server);
    const { dialog, confirm } = await ask('Submit');
    server.records = [submittal({ rowVersion: 5, actions: [] })];
    await confirm();
    await within(dialog).findByRole('alert');
    await confirm();
    await waitFor(() => {
      expect(sent(submitSubmittalRoute)).toHaveLength(2);
    });
    const [first, second] = sent(submitSubmittalRoute);
    expect(second?.ifMatch).toBe(first?.ifMatch);
    expect(second?.idempotencyKey).toBe(first?.idempotencyKey);
  });

  it.each([409, 412])('makes_the_person_look_again_after_a_%s', async (status) => {
    const { sent } = await open({
      records: [DRAFT],
      failOnce: { submitSubmittal: [refusal(status, 'STALE_VERSION', 'submitSubmittal')] },
    });
    const { dialog, confirm } = await ask('Submit');
    await confirm();
    await within(dialog).findByRole('alert');
    expect(within(dialog).getByRole('button', { name: 'Submit' })).toBeDisabled();
    expect(sent(submitSubmittalRoute)).toHaveLength(1);
  });
});

describe('a save whose answer was lost', () => {
  it('is_taken_as_saved_when_the_record_already_holds_the_form', async () => {
    const server: FakeSubmittals = {
      records: [DRAFT],
      failOnce: { updateSubmittal: [lost(updateSubmittalRoute)] },
    };
    await open(server);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit' });
    const title = within(dialog).getByLabelText('Title in English');
    await userEvent.clear(title);
    await userEvent.type(title, 'Tile, slip rated ');
    server.records = [{ ...DRAFT, rowVersion: 5, titleEn: 'Tile, slip rated' }];
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit' })).not.toBeInTheDocument();
    });
  });
});

describe('a recorded decision', () => {
  const decided = submittal({
    state: 'returned',
    rowVersion: 5,
    reviewSteps: [
      reviewStep({
        status: 'decided',
        outcome: 'revise_and_resubmit',
        outcomeCode: 'C',
        comment: 'Grout colour is missing.',
      }),
    ],
  });

  async function decide(server: FakeSubmittals) {
    const choice = await screen.findByRole('radio', { name: 'C · Revise and resubmit' });
    // A grey button says what is missing.
    expect(screen.getByRole('button', { name: 'Record decision' })).toHaveAccessibleDescription(
      'Choose a code above first.',
    );
    await userEvent.click(choice);
    await userEvent.type(screen.getByRole('textbox'), 'Grout colour is missing.');
    await userEvent.click(screen.getByRole('button', { name: 'Record decision' }));
    server.records = [decided];
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Record decision' })).getByRole('button', {
        name: 'Record decision',
      }),
    );
  }

  it.each([
    ['answered', {}],
    ['lost on the way back', { decideWorkflowStep: [lost(decideWorkflowStepRoute)] }],
  ])('is_announced_and_takes_the_focus_when_it_was_%s', async (_, failOnce) => {
    const server: FakeSubmittals = { records: [DECIDABLE], failOnce };
    await open(server);
    await decide(server);
    const said = await screen.findByText('Decision recorded: C · Revise and resubmit');
    const announced = said.closest('[role="status"]');
    expect(announced).not.toBeNull();
    await waitFor(() => {
      expect(announced).toHaveFocus();
    });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('the names of several companies', () => {
  it('are_joined_as_the_language_joins_a_list', async () => {
    await open({
      records: [
        submittal({
          reviewSteps: [
            reviewStep(),
            reviewStep({
              stepId: '0190c7a1-0000-7000-8000-00000000e002',
              organisationName: 'Atlas',
            }),
          ],
        }),
      ],
    });
    expect(await screen.findByText(/^With Gulf Design and Atlas since/)).toBeInTheDocument();
  });
});
