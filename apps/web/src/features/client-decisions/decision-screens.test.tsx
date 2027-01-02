import {
  answerDecisionRoute,
  createDecisionFileRoute,
  createDecisionOptionRoute,
  createDecisionRoute,
  getDecisionRoute,
  removeDecisionOptionRoute,
  submitDecisionRoute,
  updateDecisionOptionRoute,
  updateDecisionRoute,
  withdrawDecisionRoute,
  type DecisionDetail,
  listAttachmentsRoute,
  listDecisionsRoute,
  returnDecisionRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { assert, describe, expect, it } from 'vitest';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { decision, fakeDecisions, OPTIONS, type FakeDecisions } from '../../test/fake-decisions';
import { attachment } from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/client-decisions`;
const RECORD = `${REGISTER}/${decision().id}`;
const CLIENT = ['client_decision:view', 'client_decision:approve'];
const RAISER = ['client_decision:view', 'client_decision:create'];

async function open(path: string, server: FakeDecisions = {}, permissions = RAISER) {
  const decisions = fakeDecisions(server);
  await renderApp({ path, permissions, apiClient: decisions.client });
  const sent = (route: RouteContract) =>
    decisions.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { sent };
}

describe('the log of client decisions', () => {
  it('opens_on_what_the_client_has_to_decide', async () => {
    const { sent } = await open(
      REGISTER,
      { records: [decision({ actions: ['answer', 'return'] })] },
      CLIENT,
    );

    expect(await screen.findByRole('row', { name: /DEC-MT1-0001/ })).toHaveTextContent(
      'Lobby floor finish',
    );
    expect(sent(listDecisionsRoute).at(-1)?.query).toMatchObject({ mine: 'true' });
    expect(screen.queryByRole('button', { name: 'New decision' })).not.toBeInTheDocument();
  });

  it('opens_on_everything_when_nothing_waits_and_marks_what_is_late', async () => {
    await open(REGISTER, { records: [decision({ overdue: true, daysLate: 2 })] });

    const row = await screen.findByRole('row', { name: /DEC-MT1-0001/ });
    expect(row).toHaveTextContent('Late by 2 working days');
  });

  it('raises_a_decision_only_with_its_date_and_who_decides', async () => {
    const { sent } = await open(REGISTER);
    await userEvent.click(await screen.findByRole('button', { name: 'New decision' }));
    const dialog = screen.getByRole('dialog', { name: 'New decision' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(sent(createDecisionRoute)).toEqual([]);

    await userEvent.type(within(dialog).getByLabelText(/^Title in English/), 'Door handles');
    await userEvent.selectOptions(
      within(dialog).getByLabelText(/^Kind of decision/),
      'Finish selection',
    );
    await within(dialog).findByRole('option', { name: 'Palm Developments' });
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Asked of/), 'Palm Developments');
    await userEvent.selectOptions(
      within(dialog).getByLabelText(/^Whose work is affected/),
      'Gulf Build',
    );
    await userEvent.type(within(dialog).getByLabelText(/^Decide by/), '2099-04-01');
    await userEvent.selectOptions(
      within(dialog).getByLabelText(/^Why this date/),
      'Agreed in a meeting',
    );
    await userEvent.click(within(dialog).getByLabelText('Programme'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(createDecisionRoute)).toHaveLength(1);
    });
    expect(sent(createDecisionRoute)[0]?.body).toMatchObject({
      titleEn: 'Door handles',
      titleAr: null,
      dueDate: '2099-04-01',
      dueReasonCode: 'agreed_in_meeting',
      effectAreas: ['programme'],
    });
  });
});

describe('one decision', () => {
  it('says_that_an_answer_needs_a_signature_and_sends_none', async () => {
    const { sent } = await open(
      RECORD,
      { records: [decision({ actions: ['answer', 'return'] })] },
      CLIENT,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Decide' }));
    const dialog = screen.getByRole('dialog', { name: 'Your decision' });

    expect(dialog).toHaveTextContent('Signing is not ready yet');
    await userEvent.click(within(dialog).getByLabelText('Grey granite'));
    const record = within(dialog).getByRole('button', { name: 'Record the decision' });
    expect(record).toBeDisabled();
    await userEvent.click(record);
    expect(sent(answerDecisionRoute)).toEqual([]);
  });

  it('does_not_call_an_unsigned_answer_decided', async () => {
    await open(RECORD, { records: [decision({ status: 'decided' })] }, CLIENT);

    expect(await screen.findByText('Answered, waiting for the signature')).toBeInTheDocument();
    expect(screen.queryByText('Decided')).not.toBeInTheDocument();
  });

  it('does_not_send_back_without_saying_why', async () => {
    const { sent } = await open(
      RECORD,
      { records: [decision({ actions: ['answer', 'return'] })] },
      CLIENT,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Ask for other options' }));
    const dialog = screen.getByRole('dialog', { name: 'Ask for other options' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Send back' }));
    expect(sent(returnDecisionRoute)).toEqual([]);
    await userEvent.type(within(dialog).getByLabelText(/^What should change/), 'Darker stone.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send back' }));

    await waitFor(() => {
      expect(sent(returnDecisionRoute)[0]?.body).toEqual({ comment: 'Darker stone.' });
    });
  });

  it('shows_why_it_came_back_and_takes_another_option', async () => {
    const { sent } = await open(RECORD, {
      records: [decision({ status: 'returned', actions: ['edit'], decisionNote: 'Darker stone.' })],
    });
    expect(await screen.findByRole('heading', { name: 'Why it came back' })).toBeInTheDocument();
    expect(screen.getByText('Darker stone.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Add an option' }));
    const dialog = screen.getByRole('dialog', { name: 'Add an option' });
    await userEvent.type(within(dialog).getByLabelText(/^Option in English/), 'Black basalt');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(createDecisionOptionRoute)[0]?.body).toMatchObject({ labelEn: 'Black basalt' });
    });
  });

  it('offers_nothing_to_someone_who_may_only_read', async () => {
    await open(RECORD, { files: [attachment({ filename: 'stone.pdf' })] }, [
      'client_decision:view',
    ]);

    expect(await screen.findByText('Grey granite')).toBeInTheDocument();
    for (const name of ['Decide', 'Edit', 'Add an option', 'Upload']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    // A file with no role is not part of the decision, so a reader is not shown it.
    expect(await screen.findByText('No files')).toBeInTheDocument();
    expect(screen.queryByText('stone.pdf')).not.toBeInTheDocument();
  });

  it('asks_before_saying_that_a_file_holds_no_prices', async () => {
    const { sent } = await open(RECORD, {
      records: [decision({ status: 'draft', actions: ['edit'] })],
      files: [attachment({ filename: 'stone.pdf' })],
    });
    const attach = await screen.findByRole('button', { name: 'Add stone.pdf to the decision' });
    expect(attach).toBeDisabled();
    // The first box belongs to the waiting upload, the second to the upload form.
    const [onFile, onForm] = screen.getAllByRole('checkbox', {
      name: 'This file holds no prices or amounts',
    });
    assert(onFile && onForm);

    // The tick of the upload form does not carry over to the next file chosen.
    const input = document.querySelector<HTMLInputElement>('input[type=file]');
    assert(input);
    await userEvent.upload(input, new File(['a'], 'first.pdf'));
    await userEvent.click(onForm);
    await userEvent.upload(input, new File(['b'], 'second.pdf'));
    expect(onForm).not.toBeChecked();
    expect(sent(createDecisionFileRoute)).toEqual([]);

    await userEvent.click(onFile);
    await userEvent.click(attach);
    await waitFor(() => {
      expect(sent(createDecisionFileRoute)[0]?.body).toMatchObject({ role: 'decision_support' });
    });
  });

  it('reads_the_files_again_once_one_is_taken_off', async () => {
    const file = attachment({ filename: 'wrong.pdf' });
    const { sent } = await open(RECORD, {
      records: [
        decision({
          status: 'draft',
          actions: ['edit'],
          files: [
            {
              id: '0190c7a1-0000-7000-8000-000000000f11',
              optionId: null,
              attachmentId: file.id,
              role: 'decision_support',
            },
          ],
        }),
      ],
      files: [file],
    });
    const remove = await screen.findByRole('button', { name: 'Remove wrong.pdf' });
    const before = sent(listAttachmentsRoute).length;

    await userEvent.click(remove);

    await waitFor(() => {
      expect(sent(listAttachmentsRoute).length).toBeGreaterThan(before);
    });
  });

  it('says_not_found_for_what_the_company_cannot_see', async () => {
    await open(RECORD, { records: [] });

    expect(await screen.findByRole('heading', { name: /not found/i })).toBeInTheDocument();
  });

  it('says_not_found_for_what_the_person_may_not_read', async () => {
    await open(RECORD, { refuseReading: refusal(403, 'FORBIDDEN', 'getDecision') });

    expect(await screen.findByRole('heading', { name: /not found/i })).toBeInTheDocument();
  });

  it('asks_before_an_option_is_removed', async () => {
    const { sent } = await open(RECORD, {
      records: [decision({ status: 'draft', actions: ['edit'] })],
    });

    await userEvent.click(
      await screen.findByRole('button', { name: 'Remove option Grey granite' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Remove option' });
    expect(dialog).toHaveTextContent('Grey granite');
    expect(sent(removeDecisionOptionRoute)).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(sent(removeDecisionOptionRoute)).toHaveLength(1);
    });
  });
});

/** Another person saves while a dialog is open: the server's record moves to version 4. */
describe('a change made while a form is open', () => {
  const draft = (changes: Partial<DecisionDetail> = {}) =>
    decision({ status: 'draft', actions: ['edit', 'submit'], ...changes });
  const theirs = () => draft({ rowVersion: 4, description: 'Rewritten by a colleague.' });

  /** A failure that leaves the change open: the page reads the record again. */
  const unanswered = () => refusal(500, 'INTERNAL', 'save');
  const overtaken = () => refusal(412, 'STALE_VERSION', 'save');

  async function openDialog(button: string, title: string, server: FakeDecisions) {
    const { sent } = await open(RECORD, server);
    await userEvent.click(await screen.findByRole('button', { name: button }));
    return { sent, dialog: screen.getByRole('dialog', { name: title }) };
  }

  it('sends_a_command_on_the_version_the_person_was_asked_about', async () => {
    const server: FakeDecisions = { records: [draft()] };
    const { sent, dialog } = await openDialog('Send to the client', 'Send the decision', server);
    server.records = [theirs()];
    server.refuseChanges = unanswered();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      expect(sent(getDecisionRoute).length).toBeGreaterThan(1);
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(sent(submitDecisionRoute).map((call) => call?.ifMatch)).toEqual([3, 3]);
    });
  });

  it('stops_a_command_that_can_no_longer_work', async () => {
    const server: FakeDecisions = { records: [draft()], refuseChanges: overtaken() };
    const { dialog } = await openDialog('Send to the client', 'Send the decision', server);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: 'Send' })).toBeDisabled();
    });
  });

  it('keeps_what_was_typed_and_takes_the_new_version_of_a_draft', async () => {
    const server: FakeDecisions = { records: [draft()] };
    const { sent, dialog } = await openDialog('Edit', 'Edit', server);
    const title = within(dialog).getByLabelText(/^Title in English/);
    await userEvent.clear(title);
    await userEvent.type(title, 'Lobby stone');
    server.records = [theirs()];
    server.refuseChanges = overtaken();

    const save = within(dialog).getByRole('button', { name: 'Save' });
    await userEvent.click(save);
    await waitFor(() => {
      expect(save).toBeDisabled();
    });
    expect(title).toHaveValue('Lobby stone');
    delete server.refuseChanges;
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use the latest version' }));
    await userEvent.click(save);

    await waitFor(() => {
      expect(sent(updateDecisionRoute)).toHaveLength(2);
    });
    expect(sent(updateDecisionRoute)[1]).toMatchObject({
      ifMatch: 4,
      body: { titleEn: 'Lobby stone', description: 'Rewritten by a colleague.' },
    });
  });

  it('keeps_what_was_typed_and_takes_the_new_version_of_an_option', async () => {
    const server: FakeDecisions = { records: [draft()] };
    const { sent, dialog } = await openDialog('Edit option Grey granite', 'Edit option', server);
    const name = within(dialog).getByLabelText(/^Option in English/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Black basalt');
    server.records = [theirs()];
    server.refuseChanges = unanswered();
    const save = within(dialog).getByRole('button', { name: 'Save' });

    // Unanswered: the next try still sends the version the form started from.
    await userEvent.click(save);
    await waitFor(() => {
      expect(sent(getDecisionRoute).length).toBeGreaterThan(1);
    });
    server.refuseChanges = overtaken();
    await userEvent.click(save);
    await waitFor(() => {
      expect(save).toBeDisabled();
    });
    delete server.refuseChanges;
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use the latest version' }));
    await userEvent.click(save);

    await waitFor(() => {
      expect(sent(updateDecisionOptionRoute).map((call) => call?.ifMatch)).toEqual([3, 3, 4]);
    });
    expect(sent(updateDecisionOptionRoute)[2]?.body).toMatchObject({ labelEn: 'Black basalt' });
  });

  it('keeps_the_typed_reason_and_sends_a_command_on_the_latest_version', async () => {
    const server: FakeDecisions = { records: [draft({ status: 'open', actions: ['withdraw'] })] };
    const { sent, dialog } = await openDialog('Withdraw', 'Withdraw the request', server);
    const reason = within(dialog).getByLabelText(/^Reason/);
    await userEvent.type(reason, 'No longer needed.');
    server.records = [draft({ status: 'open', actions: ['withdraw'], rowVersion: 4 })];
    server.refuseChanges = overtaken();
    const send = within(dialog).getByRole('button', { name: 'Withdraw' });

    await userEvent.click(send);
    await waitFor(() => {
      expect(send).toBeDisabled();
    });
    delete server.refuseChanges;
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use the latest version' }));
    expect(reason).toHaveValue('No longer needed.');
    await userEvent.click(send);

    await waitFor(() => {
      expect(sent(withdrawDecisionRoute).map((call) => call?.ifMatch)).toEqual([3, 4]);
    });
    expect(sent(withdrawDecisionRoute)[1]?.body).toMatchObject({ reason: 'No longer needed.' });
  });

  it('offers_no_latest_version_when_the_command_is_no_longer_allowed', async () => {
    const server: FakeDecisions = { records: [draft()] };
    const { sent, dialog } = await openDialog('Send to the client', 'Send the decision', server);
    server.records = [draft({ status: 'open', actions: [], rowVersion: 4 })];
    server.refuseChanges = overtaken();
    const read = sent(getDecisionRoute).length;

    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      expect(sent(getDecisionRoute).length).toBeGreaterThan(read);
    });

    await waitFor(() => {
      expect(
        within(dialog).queryByRole('button', { name: 'Use the latest version' }),
      ).not.toBeInTheDocument();
    });
    expect(within(dialog).getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('says_that_an_option_was_removed_before_adding_it_again', async () => {
    const server: FakeDecisions = { records: [draft()] };
    const { sent, dialog } = await openDialog('Edit option Grey granite', 'Edit option', server);
    server.records = [draft({ rowVersion: 4, options: OPTIONS.slice(0, 1) })];
    server.refuseChanges = overtaken();
    const save = within(dialog).getByRole('button', { name: 'Save' });
    await userEvent.click(save);
    await waitFor(() => {
      expect(save).toBeDisabled();
    });
    delete server.refuseChanges;

    await userEvent.click(within(dialog).getByRole('button', { name: 'Use the latest version' }));

    expect(within(dialog).getByRole('alert')).toHaveTextContent('A colleague removed this option');
    expect(within(dialog).queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(sent(createDecisionOptionRoute)).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add it again' }));
    await waitFor(() => {
      expect(sent(createDecisionOptionRoute)).toHaveLength(1);
    });
  });
});
