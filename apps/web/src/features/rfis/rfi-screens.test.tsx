import {
  answerRfiRoute,
  createRfiRoute,
  issueRfiRoute,
  listAttachmentsRoute,
  openRfiAnswerFilesRoute,
  redirectRfiRoute,
  reopenRfiRoute,
  listRfisRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import { attachment } from '../../test/fake-submittals';
import { fakeRfis, rfi, type FakeRfis, ANSWER_FILES } from '../../test/fake-rfis';
import { renderApp } from '../../test/render-app';

vi.mock('../document-control/sheet-viewer', () => ({ SheetViewer: () => null }));

const REGISTER = `/projects/${TEST_PROJECT.projectId}/document-control/rfis`;
const RECORD = `${REGISTER}/${rfi().id}`;
const RAISER = ['rfi:view', 'rfi:create'];

async function open(path: string, server: FakeRfis = {}, permissions = RAISER) {
  const rfis = fakeRfis(server);
  const app = await renderApp({ path, permissions, apiClient: rfis.client });
  const sent = (route: RouteContract) =>
    rfis.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the register of requests for information', () => {
  it('opens_on_what_waits_for_the_company', async () => {
    const { sent } = await open(REGISTER);

    expect(await screen.findByText('Nothing is waiting for your company')).toBeInTheDocument();
    expect(sent(listRfisRoute).at(-1)?.query).toMatchObject({ 'filter[waitingOn]': 'me' });
  });

  it('opens_on_everything_for_a_company_that_only_reads', async () => {
    await open(REGISTER, {}, ['rfi:view']);

    const table = await screen.findByRole('table', { name: 'Requests for information' });
    expect(await within(table).findByRole('row', { name: /RFI-MT1-0001/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New request' })).not.toBeInTheDocument();
  });

  it('says_who_holds_each_request_and_how_late_it_is', async () => {
    await open(`${REGISTER}?view=all`, {
      records: [rfi({ dueDate: '2026-01-01', overdue: true })],
    });

    const row = await screen.findByRole('row', { name: /RFI-MT1-0001/ });
    expect(row).toHaveTextContent('Ceiling height at the lift lobby');
    expect(row).toHaveTextContent('Gulf Design');
    expect(row).toHaveTextContent(/Late/);
  });

  it('raises_a_request_for_a_subcontractor', async () => {
    const { sent } = await open(REGISTER);
    await userEvent.click(await screen.findByRole('button', { name: 'New request' }));
    const dialog = screen.getByRole('dialog', { name: 'New request' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(sent(createRfiRoute)).toEqual([]);

    await userEvent.type(within(dialog).getByLabelText(/^Subject/), 'Sleeve sizes');
    await userEvent.type(within(dialog).getByLabelText(/^Question/), 'Which sizes?');
    await within(dialog).findByRole('option', { name: 'Gulf Design' });
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Asked of/), 'Gulf Design');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Discipline/), 'Structure');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^On behalf of/), 'Cool Air Works');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(createRfiRoute)).toHaveLength(1);
    });
    expect(sent(createRfiRoute)[0]?.body).toMatchObject({
      subject: 'Sleeve sizes',
      question: 'Which sizes?',
      lang: 'en',
      disciplineCode: 'STR',
      addressedOrganisationId: '0190c7a1-0000-7000-8000-00000000000b',
      subcontractorOrganisationId: '0190c7a1-0000-7000-8000-00000000000c',
    });
  });
});

describe('one request', () => {
  it('shows_the_question_with_its_place_and_who_holds_it', async () => {
    await open(RECORD);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Ceiling height at the lift lobby' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/duct runs below/)).toBeInTheDocument();
    // Once on the screen and once on the sheet that only paper shows.
    expect(screen.getAllByText('ARC-RCP-210 D')).toHaveLength(2);
    expect(screen.getByText(/With Gulf Design/)).toBeInTheDocument();
    expect(screen.queryByText('Effect on time and cost')).not.toBeInTheDocument();
  });

  it('offers_only_what_the_server_lists', async () => {
    await open(RECORD, { records: [rfi({ actions: ['answer'] })] });

    expect(await screen.findByRole('button', { name: 'Answer' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask back' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
  });

  it('sends_an_answer_with_what_it_means_for_time_and_cost', async () => {
    const { sent } = await open(RECORD, { records: [rfi({ actions: ['answer'] })] });
    await userEvent.click(await screen.findByRole('button', { name: 'Answer' }));
    const dialog = screen.getByRole('dialog', { name: 'Answer the request' });

    await userEvent.type(within(dialog).getByLabelText(/^Your answer/), 'Lower the ceiling.');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'It affects time' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send the answer' }));

    await waitFor(() => {
      expect(sent(answerRfiRoute)).toHaveLength(1);
    });
    expect(sent(answerRfiRoute)[0]).toMatchObject({
      body: { body: 'Lower the ceiling.', lang: 'en', timeImpact: true, costImpact: false },
      ifMatch: 2,
    });
    expect(sent(answerRfiRoute)[0]?.idempotencyKey).toEqual(expect.any(String));
  });

  it('sends_an_answer_back_with_the_reason', async () => {
    const answered = rfi({ state: 'answered', actions: ['close', 'reopen'] });
    const { sent } = await open(RECORD, { records: [answered] });
    await userEvent.click(await screen.findByRole('button', { name: 'Send back' }));
    const dialog = screen.getByRole('dialog', { name: 'Send the answer back' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Send back' }));
    expect(sent(reopenRfiRoute)).toEqual([]);
    await userEvent.type(within(dialog).getByLabelText(/^Why it does not/), 'No level given.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send back' }));

    await waitFor(() => {
      expect(sent(reopenRfiRoute)).toHaveLength(1);
    });
    expect(sent(reopenRfiRoute)[0]).toMatchObject({
      body: { body: 'No level given.', lang: 'en' },
      ifMatch: 2,
    });
  });

  it('opens_a_place_for_the_files_of_an_answer_only_when_asked', async () => {
    const { sent } = await open(RECORD, { records: [rfi({ actions: ['answer'] })] });
    const add = await screen.findByRole('button', { name: 'Add files to your answer' });
    expect(sent(openRfiAnswerFilesRoute)).toEqual([]);

    await userEvent.click(add);

    await waitFor(() => {
      expect(sent(listAttachmentsRoute).at(-1)).toMatchObject({
        query: { recordType: 'rfi_answer', recordId: ANSWER_FILES },
      });
    });
    expect(screen.getByText(/Only your company sees them/)).toBeInTheDocument();
  });

  it('offers_no_answer_files_to_who_cannot_answer', async () => {
    await open(RECORD, { records: [rfi({ actions: [] })] });

    expect(await screen.findByRole('heading', { name: 'Question' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Add files to your answer' }),
    ).not.toBeInTheDocument();
  });

  it('holds_the_answer_back_while_a_file_is_checked_and_names_it', async () => {
    const record = rfi({ actions: ['answer'], answerFilesRecordId: ANSWER_FILES });
    await open(RECORD, {
      records: [record],
      files: [attachment({ filename: 'plan.pdf', status: 'quarantined' })],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Answer' }));
    const dialog = screen.getByRole('dialog', { name: 'Answer the request' });

    expect(await within(dialog).findByText(/plan\.pdf is still being/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Send the answer' })).toBeDisabled();
  });

  it('offers_another_company_when_the_one_asked_has_left', async () => {
    const record = rfi({ toBeSentAgain: true, actions: ['redirect'] });
    const { sent } = await open(RECORD, { records: [record] });
    expect(await screen.findByText(/left the project/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Send again' }));
    const dialog = screen.getByRole('dialog', { name: 'Send the request again' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));

    expect(sent(redirectRfiRoute)).toEqual([]);
    expect(within(dialog).getByText('Required.')).toBeInTheDocument();
  });

  it('says_the_day_and_the_time_an_answer_is_due', async () => {
    await open(RECORD, { records: [rfi({ dueDate: '2026-12-19' })] });

    expect(await screen.findByText(/Answer due .*19 Dec 2026, 11:59:59.PM/)).toBeInTheDocument();
  });

  it('narrows_the_whole_register_to_one_state_and_keeps_it_in_the_address', async () => {
    const { sent, router } = await open(`${REGISTER}?view=all`);
    const states = await screen.findByRole('combobox', { name: 'State' });

    await userEvent.selectOptions(states, 'Answered');

    await waitFor(() => {
      expect(sent(listRfisRoute).at(-1)).toMatchObject({
        query: { 'filter[state]': 'answered' },
      });
    });
    expect(router.state.location.search).toEqual({ view: 'all', state: 'answered' });
  });

  it('asks_before_it_sends_a_draft', async () => {
    const draft = rfi({
      state: 'draft',
      reference: null,
      dueDate: null,
      sentAt: null,
      actions: ['edit', 'issue'],
    });
    const { sent } = await open(RECORD, { records: [draft] });

    await userEvent.click(await screen.findByRole('button', { name: 'Send' }));
    expect(sent(issueRfiRoute)).toEqual([]);
    const dialog = screen.getByRole('dialog', { name: 'Send the request' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(sent(issueRfiRoute)).toHaveLength(1);
    });
  });

  it('shows_the_answer_and_the_effect_to_who_is_told', async () => {
    await open(RECORD, {
      records: [
        rfi({
          state: 'answered',
          costImpact: false,
          timeImpact: true,
          entries: [
            {
              id: '0190c7a1-0000-7000-8000-00000000e0a1',
              kind: 'answer',
              body: 'Lower the ceiling.',
              lang: 'en',
              organisationId: '0190c7a1-0000-7000-8000-00000000000b',
              organisationName: 'Gulf Design',
              createdAt: '2026-12-12T06:00:00.000Z',
              costImpact: false,
              timeImpact: true,
              filesRecordId: null,
            },
          ],
        }),
      ],
    });

    expect(await screen.findByText('Lower the ceiling.')).toBeInTheDocument();
    expect(screen.getByText('Effect on time and cost')).toBeInTheDocument();
    expect(screen.getByText('Affects time')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
  });

  it('is_the_not_found_page_when_the_server_does_not_show_it', async () => {
    await open(RECORD, { records: [] });

    expect(await screen.findByRole('heading', { name: /not found/i })).toBeInTheDocument();
  });
});
