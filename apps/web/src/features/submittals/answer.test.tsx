import {
  askForSubmittalDocumentsAgainRoute,
  downloadAttachmentRoute,
  getSubmittalRoute,
  type MarkupAnnotation,
  type SubmittalDetail,
  type SubmittalStampedFile,
} from '@pm/contracts';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import {
  attachment,
  fakeSubmittals,
  reviewStep,
  sealedLayer,
  submittal,
  type FakeSubmittals,
} from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';
import { saveFile } from '../document-control/file-access';
import type * as Access from '../document-control/file-access';

// The viewer draws on a canvas with a worker; here it only says which sheet it was given.
vi.mock('../document-control/sheet-viewer', () => ({
  SheetViewer: ({ label }: { label: string }) => <p>viewer: {label}</p>,
}));
vi.mock('../document-control/file-access', async (load) => ({
  ...(await load<typeof Access>()),
  saveFile: vi.fn(),
}));

const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const RECORD = `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${submittal().id}`;
const UPLOAD = attachment({ id: id('0a001'), filename: 'layout.pdf' });
const STAMPED = attachment({ id: id('0b001'), filename: 'layout (reviewed).pdf' });
const SHEET = attachment({ id: id('0c001'), filename: 'MT-SHD-AR-021 review sheet.pdf' });

const document = (file: typeof SHEET, changes: Partial<SubmittalStampedFile> = {}) => ({
  revisionId: id('0f101'),
  revisionNo: 0,
  stepId: id('0e001'),
  organisationId: id('0000b'),
  organisationName: 'Gulf Design',
  state: 'ready' as const,
  file: { attachmentId: file.id, filename: file.filename },
  ...changes,
});
const stamped = (changes: Partial<SubmittalStampedFile> = {}) => ({
  ...document(STAMPED),
  sourceAttachmentId: UPLOAD.id,
  ...changes,
});

const decided = reviewStep({
  status: 'decided',
  outcome: 'revise_and_resubmit',
  outcomeCode: 'C',
  comment: 'Move the door to grid line 4.',
  decidedAt: '2026-12-20T06:00:00.000Z',
});

const returned = (changes: Partial<SubmittalDetail> = {}) =>
  submittal({
    kind: 'shop_drawing',
    state: 'returned',
    outcome: 'revise_and_resubmit',
    outcomeCode: 'C',
    reviewSteps: [decided],
    files: [
      { attachmentId: UPLOAD.id, role: 'primary', copyState: 'ready', copyFailureCode: null },
    ],
    reviewSheets: [document(SHEET)],
    stampedFiles: [stamped()],
    ...changes,
  });

async function open(server: FakeSubmittals) {
  const submittals = fakeSubmittals({ files: [UPLOAD, STAMPED, SHEET], ...server });
  await renderApp({ path: RECORD, permissions: ['submittal:view'], apiClient: submittals.client });
  await screen.findByRole('heading', { level: 2, name: 'Files' });
  const downloads = () =>
    submittals.call.mock.calls
      .filter(([route]) => route.operationId === downloadAttachmentRoute.operationId)
      .map(([, options]) => options?.params?.['attachmentId']);
  const reads = () =>
    submittals.call.mock.calls.filter(
      ([route]) => route.operationId === getSubmittalRoute.operationId,
    );
  const asks = () =>
    submittals.call.mock.calls
      .filter(([route]) => route.operationId === askForSubmittalDocumentsAgainRoute.operationId)
      .map(([, options]) => options);
  return { downloads, reads, asks };
}

const answer = () => screen.getByRole('region', { name: 'Answer to revision 0' });
const views = () => screen.getByRole('group', { name: 'Show in the viewer' });

afterEach(() => {
  vi.useRealTimers();
});

describe('the answer of a submittal', () => {
  it('says_the_code_the_words_the_company_the_date_and_the_comment_once', async () => {
    await open({ records: [returned()] });
    const card = answer();
    expect(within(card).getByRole('heading', { level: 2 })).toBeInTheDocument();
    expect(card).toHaveTextContent('Revise and resubmit');
    expect(within(card).getByText('C', { selector: 'bdi' })).toBeInTheDocument();
    expect(card).toHaveTextContent('Gulf Design');
    expect(card).toHaveTextContent('20 Dec 2026');
    expect(screen.getAllByText('Move the door to grid line 4.')).toHaveLength(1);
  });

  it('puts_the_review_trail_after_the_document_once_there_is_an_answer', async () => {
    await open({ records: [returned()] });
    const [trail] = screen.getAllByRole('list', { name: 'Review steps' });
    if (!trail) throw new Error('No trail.');
    expect(answer().compareDocumentPosition(trail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(views().compareDocumentPosition(trail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('is_not_the_contractors_own_check_while_the_review_goes_on', async () => {
    const check = reviewStep({ ...decided, stepKey: 'contractorCheck', stageIndex: 0 });
    await open({
      records: [submittal({ reviewSteps: [check, reviewStep({ stepId: id('0e002') })] })],
    });
    expect(screen.queryByRole('region', { name: /^Answer to/ })).not.toBeInTheDocument();
  });

  it('is_not_the_contractors_own_check_after_a_withdrawal_during_the_review', async () => {
    // Withdrawn while the consultant still had it: the round never ended.
    const check = reviewStep({
      ...decided,
      stepKey: 'contractorCheck',
      stageIndex: 0,
      outcome: 'approved',
      outcomeCode: 'A',
    });
    const undecided = reviewStep({ stepId: id('0e002'), status: 'cancelled' });
    await open({
      records: [submittal({ state: 'withdrawn', reviewSteps: [check, undecided] })],
    });
    expect(screen.queryByRole('region', { name: /^Answer to/ })).not.toBeInTheDocument();
  });

  it('is_not_shown_once_the_submittal_was_recalled', async () => {
    // Recalled before the consultant decided: it is a draft again, with the check it had.
    const check = reviewStep({ ...decided, stepKey: 'contractorCheck', stageIndex: 0 });
    await open({ records: [submittal({ state: 'draft', reviewSteps: [check] })] });
    expect(screen.queryByRole('region', { name: /^Answer to/ })).not.toBeInTheDocument();
  });

  it('is_the_decision_of_the_highest_stage_of_an_ended_round', async () => {
    const check = reviewStep({
      ...decided,
      stepId: id('0e000'),
      stepKey: 'contractorCheck',
      stageIndex: 0,
      organisationName: 'Northern Builders',
      outcome: 'approved',
      outcomeCode: 'A',
      comment: null,
    });
    await open({
      records: [returned({ reviewSteps: [check, { ...decided, stageIndex: 1 }] })],
    });
    expect(within(answer()).getByRole('heading', { level: 2 })).toHaveTextContent(/resubmit/i);
    expect(answer()).not.toHaveTextContent('Northern Builders');
  });

  it('is_the_worse_of_two_answers_given_side_by_side_and_keeps_the_stamped_document', async () => {
    const consultant = reviewStep({
      ...decided,
      outcome: 'approved',
      outcomeCode: 'A',
      comment: null,
    });
    const adviser = reviewStep({
      ...decided,
      stepId: id('0e002'),
      stepKey: 'hseReview',
      outcome: 'approved_with_comments',
      outcomeCode: 'B',
      comment: 'Add a rescue plan.',
    });
    await open({
      records: [
        returned({
          kind: 'method_statement',
          state: 'approved_with_comments',
          outcome: 'approved_with_comments',
          outcomeCode: 'B',
          reviewSteps: [consultant, adviser],
        }),
      ],
    });

    expect(within(answer()).getByRole('heading', { level: 2 })).toHaveTextContent(
      /approved with comments/i,
    );
    expect(answer()).toHaveTextContent('Add a rescue plan.');
    // Only the consultant's step stamps; the answer being the adviser's does not hide it.
    expect(
      await screen.findByRole('button', { name: 'Stamped document', pressed: true }),
    ).toBeInTheDocument();
  });

  it('never_shows_the_stamped_file_to_a_role_whose_file_list_is_refused', async () => {
    // The server refuses every time, however often the page asks.
    const refused = refusal(403, 'FORBIDDEN', 'listAttachments');
    const submittals = fakeSubmittals({
      files: [UPLOAD, STAMPED, SHEET],
      records: [returned()],
      failOnce: { listAttachments: Array.from({ length: 5000 }, () => refused) },
    });
    await renderApp({
      path: RECORD,
      permissions: ['submittal:view'],
      apiClient: submittals.client,
    });
    const lists = () =>
      submittals.call.mock.calls.filter(([route]) => route.operationId === 'listAttachments')
        .length;

    expect(await screen.findAllByText('Files are not open to your role.')).not.toHaveLength(0);
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));

    // Each part of the page asks once at most. Without an end it was a thousand a second.
    expect(lists()).toBeLessThan(10);
    expect(screen.queryByText(`viewer: File ${STAMPED.filename}`)).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Show in the viewer' })).not.toBeInTheDocument();
  });

  it('stays_after_a_withdrawal_of_a_round_that_had_sent_it_back', async () => {
    await open({ records: [returned({ state: 'withdrawn', outcome: null, outcomeCode: null })] });
    expect(answer()).toBeInTheDocument();
  });

  it('opens_the_stamped_drawing_first_with_the_original_and_the_sheet_one_click_away', async () => {
    await open({ records: [returned()] });
    expect(await screen.findByText(`viewer: File ${STAMPED.filename}`)).toBeInTheDocument();
    const stampedButton = within(views()).getByRole('button', { name: 'Stamped drawing' });
    expect(stampedButton).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(views()).getByRole('button', { name: 'As sent' }));
    expect(await screen.findByText(`viewer: File ${UPLOAD.filename}`)).toBeInTheDocument();
    await userEvent.click(within(views()).getByRole('button', { name: 'Review sheet' }));
    expect(await screen.findByText(`viewer: File ${SHEET.filename}`)).toBeInTheDocument();
  });

  it('saves_the_stamped_drawing_and_the_review_sheet_from_the_answer', async () => {
    vi.mocked(saveFile).mockClear();
    const { downloads } = await open({ records: [returned()] });
    await userEvent.click(within(answer()).getByRole('button', { name: 'Save review sheet' }));
    await waitFor(() => {
      expect(saveFile).toHaveBeenCalledTimes(1);
    });
    expect(downloads()).toContain(SHEET.id);
    await userEvent.click(within(answer()).getByRole('button', { name: 'Save stamped drawing' }));
    await waitFor(() => {
      expect(saveFile).toHaveBeenCalledTimes(2);
    });
  });

  it('does_not_list_the_generated_files_as_uploads_outside_the_submittal', async () => {
    await open({ records: [returned()] });
    await screen.findByText(`viewer: File ${STAMPED.filename}`);
    expect(
      screen.queryByRole('heading', { name: 'Uploaded, not part of this submittal' }),
    ).not.toBeInTheDocument();
  });

  it('waits_for_a_document_being_prepared_and_shows_it_by_itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-20T06:00:30.000Z'));
    const preparing = { state: 'preparing' as const, file: null };
    const records = [
      returned({ reviewSheets: [document(SHEET, preparing)], stampedFiles: [stamped(preparing)] }),
    ];
    await open({ records });
    expect(answer()).toHaveTextContent('Being prepared');
    expect(answer()).toHaveTextContent('appear here by themselves');
    records[0] = returned();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(await screen.findByText(`viewer: File ${STAMPED.filename}`)).toBeInTheDocument();
    expect(answer()).not.toHaveTextContent('Being prepared');
  });

  it('is_not_late_by_the_clock_of_the_browser', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2027-01-01T00:00:00.000Z'));
    const preparing = { state: 'preparing' as const, file: null };
    await open({
      records: [
        returned({
          reviewSheets: [document(SHEET, preparing)],
          stampedFiles: [stamped(preparing)],
        }),
      ],
    });
    expect(answer()).toHaveTextContent('appear here by themselves');
    expect(answer()).not.toHaveTextContent('taking longer than usual');
    expect(within(answer()).queryByRole('button', { name: 'Ask again' })).not.toBeInTheDocument();
  });

  it('says_it_is_late_stops_asking_and_lets_the_reader_check', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const preparing = { state: 'preparing' as const, file: null, isLate: true as const };
    const { reads } = await open({
      records: [
        returned({
          reviewSheets: [document(SHEET, preparing)],
          stampedFiles: [stamped(preparing)],
        }),
      ],
    });
    expect(answer()).toHaveTextContent('taking longer than usual');
    for (let minute = 0; minute < 12; minute += 1) {
      await act(() => vi.advanceTimersByTimeAsync(60_000));
    }
    const asked = reads().length;
    expect(asked).toBeGreaterThan(5);
    expect(asked).toBeLessThan(80);
    await act(() => vi.advanceTimersByTimeAsync(600_000));
    expect(reads()).toHaveLength(asked);
    fireEvent.click(within(answer()).getByRole('button', { name: 'Check now' }));
    await waitFor(() => {
      expect(reads().length).toBeGreaterThan(asked);
    });
  });

  const failedRecord = () => {
    const failed = { state: 'failed' as const, file: null };
    return returned({
      reviewSheets: [document(SHEET, failed)],
      stampedFiles: [stamped(failed)],
    });
  };
  const askAgain = () => within(answer()).getByRole('button', { name: 'Ask again' });

  it('says_a_document_could_not_be_made_and_asks_for_it_again', async () => {
    const records = [failedRecord()];
    const { asks, reads } = await open({ records });
    expect(answer()).toHaveTextContent('could not be made');
    expect(answer()).toHaveTextContent('The decision stands');
    expect(await screen.findByText(`viewer: File ${UPLOAD.filename}`)).toBeInTheDocument();
    const before = reads().length;

    await userEvent.click(askAgain());

    await waitFor(() => {
      expect(reads().length).toBeGreaterThan(before);
    });
    expect(asks()).toHaveLength(1);
    expect(asks()[0]?.params).toMatchObject({ stepId: decided.stepId });
    expect(asks()[0]?.idempotencyKey).toBeTruthy();
    // Until the worker has picked it up, the record still says that it failed.
    expect(answer()).toHaveTextContent('Being prepared');
    expect(answer()).not.toHaveTextContent('could not be made');
  });

  it.each([
    ['nothing was left to ask for', { asked: 0 }, 'Nothing needed asking again'],
    [
      'it was asked too often',
      { failOnce: { askForSubmittalDocumentsAgain: [refusal(422, 'RECORD_STATE_INVALID', 'x')] } },
      'asked for too often',
    ],
    [
      'the document is no longer told',
      { failOnce: { askForSubmittalDocumentsAgain: [refusal(404, 'NOT_FOUND', 'x')] } },
      'no longer available',
    ],
  ])('says_so_when_%s', async (_why, server, words) => {
    await open({ records: [failedRecord()], ...server });

    await userEvent.click(askAgain());

    expect(await within(answer()).findByText(new RegExp(words))).toBeInTheDocument();
  });

  it('says_that_a_document_of_an_earlier_revision_is_being_prepared_or_failed', async () => {
    const earlier = { revisionId: id('0f100'), revisionNo: 0, file: null };
    await open({
      records: [
        submittal({
          kind: 'shop_drawing',
          revisionNo: 1,
          reviewSheets: [document(SHEET, { ...earlier, state: 'failed' })],
          stampedFiles: [stamped({ ...earlier, state: 'preparing' })],
          revisions: [
            ...submittal().revisions.map((entry) => ({ ...entry, revisionNo: 1 })),
            {
              id: id('0f100'),
              revisionNo: 0,
              state: 'returned',
              outcome: 'revise_and_resubmit',
              outcomeCode: 'C',
              submittedAt: '2026-12-01T06:00:00.000Z',
              reviewDueOn: null,
              resubmissionDueOn: null,
            },
          ],
        }),
      ],
    });
    expect(
      await screen.findByText('Revision 0: a document is being prepared.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Revision 0: a document could not be made.')).toBeInTheDocument();
  });

  it('says_nothing_of_documents_the_reader_is_not_told_of', async () => {
    await open({ records: [returned({ reviewSheets: [], stampedFiles: [] })], files: [UPLOAD] });
    expect(answer()).not.toHaveTextContent(/stamped|review sheet/i);
    expect(screen.queryByRole('group', { name: 'Show in the viewer' })).not.toBeInTheDocument();
  });

  it('offers_no_document_to_a_role_that_opens_no_file_of_the_record', async () => {
    const earlier = { revisionId: id('0f100'), revisionNo: 0 };
    const refused = refusal(403, 'FORBIDDEN', 'listAttachments');
    await open({
      records: [
        returned({
          reviewSheets: [document(SHEET), document(SHEET, earlier)],
          stampedFiles: [],
          revisions: [
            ...returned().revisions,
            {
              id: id('0f100'),
              revisionNo: 0,
              state: 'returned',
              outcome: 'revise_and_resubmit',
              outcomeCode: 'C',
              submittedAt: '2026-12-01T06:00:00.000Z',
              reviewDueOn: null,
              resubmissionDueOn: null,
            },
          ],
        }),
      ],
      failOnce: { listAttachments: Array.from({ length: 8 }, () => refused) },
    });
    expect(await screen.findAllByText('Files are not open to your role.')).not.toHaveLength(0);
    expect(screen.queryByRole('button', { name: /review sheet/i })).not.toBeInTheDocument();
  });

  it('keeps_the_sheet_and_the_stamped_file_of_an_earlier_revision', async () => {
    const earlier = { revisionId: id('0f100'), revisionNo: 0 };
    await open({
      records: [
        submittal({
          kind: 'shop_drawing',
          revisionNo: 1,
          reviewSheets: [document(SHEET, earlier)],
          stampedFiles: [stamped(earlier)],
          revisions: [
            ...submittal().revisions.map((entry) => ({ ...entry, revisionNo: 1 })),
            {
              id: id('0f100'),
              revisionNo: 0,
              state: 'returned',
              outcome: 'revise_and_resubmit',
              outcomeCode: 'C',
              submittedAt: '2026-12-01T06:00:00.000Z',
              reviewDueOn: null,
              resubmissionDueOn: null,
            },
          ],
        }),
      ],
    });
    expect(screen.queryByRole('region', { name: /^Answer to/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Open stamped drawing, revision 0' }));
    expect(await screen.findByText(`viewer: File ${STAMPED.filename}`)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Save review sheet, revision 0' }),
    ).toBeInTheDocument();
  });
});

describe('the marks of the review', () => {
  it('are_shown_first_and_named_as_missing_from_the_stamped_file', async () => {
    const mark: MarkupAnnotation = {
      page: 1,
      kind: 'rectangle',
      geometry: { rect: [1, 1, 1_000, 1_000] },
    };
    await open({
      records: [returned()],
      sealed: [sealedLayer(UPLOAD.id, [mark, mark])],
    });
    expect(await screen.findByText(`viewer: File ${UPLOAD.filename}`)).toBeInTheDocument();
    const marked = within(views()).getByRole('button', { name: 'With the marks of the review' });
    expect(marked).toHaveAttribute('aria-pressed', 'true');
    expect(answer()).toHaveTextContent('Not in the stamped file: 2 marks.');
    await userEvent.click(within(views()).getByRole('button', { name: 'Stamped drawing' }));
    expect(await screen.findByText(`viewer: File ${STAMPED.filename}`)).toBeInTheDocument();
    await userEvent.click(within(answer()).getByRole('button', { name: 'See them on the sheet' }));
    expect(await screen.findByText(`viewer: File ${UPLOAD.filename}`)).toBeInTheDocument();
  });
});
