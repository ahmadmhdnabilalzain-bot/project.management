import {
  discardSubmittalRevisionRoute,
  listAttachmentsRoute,
  submitSubmittalRoute,
  type RouteContract,
} from '@pm/contracts';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/errors';
import { TEST_PROJECT } from '../../test/fake-api';
import {
  attachment,
  fakeSubmittals,
  namedFile,
  submittal,
  type FakeSubmittals,
} from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';

vi.mock('../document-control/sheet-viewer', () => ({ SheetViewer: () => null }));

const RECORD = `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${submittal().id}`;
const SHEET = attachment();
const DRAFT = submittal({
  state: 'draft',
  ref: null,
  reviewSteps: [],
  actions: ['edit', 'submit'],
  files: [namedFile(SHEET.id, 'datasheet')],
});

async function open(server: FakeSubmittals) {
  const submittals = fakeSubmittals(server);
  await renderApp({ path: RECORD, permissions: ['submittal:view'], apiClient: submittals.client });
  const sent = (route: RouteContract) =>
    submittals.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { sent };
}

const copyRefusal = (code: string, message: string) =>
  new ApiError({
    code,
    status: 422,
    operation: submitSubmittalRoute.operationId,
    message: 'refused',
    problem: {
      type: 'about:blank',
      title: 'Refused',
      status: 422,
      code,
      requestId: 'req-test',
      errors: [{ path: `files.${SHEET.id}`, message }],
    },
  });

async function submit(error: ApiError) {
  await open({ records: [DRAFT], files: [SHEET], failOnce: { submitSubmittal: [error] } });
  await userEvent.click(await screen.findByRole('button', { name: 'Submit' }));
  const dialog = screen.getByRole('dialog', { name: 'Submit' });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));
  await within(dialog).findByRole('alert');
  return dialog;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('a file whose copy for review stops the submit', () => {
  it('is_named_while_the_copy_is_being_made', async () => {
    const dialog = await submit(
      copyRefusal('SUBMITTAL_COPY_NOT_READY', 'The copy for review is not ready.'),
    );
    expect(dialog).toHaveTextContent('still being prepared');
    expect(within(dialog).getByRole('listitem')).toHaveTextContent('tile-data-sheet.pdf');
  });

  it('is_named_with_the_reason_when_no_copy_can_be_made', async () => {
    const dialog = await submit(copyRefusal('SUBMITTAL_COPY_REFUSED', 'SOURCE_ENCRYPTED'));
    expect(within(dialog).getByRole('listitem')).toHaveTextContent(
      /^tile-data-sheet\.pdf: .*password/i,
    );
  });
});

describe('a new revision', () => {
  it('says_that_the_files_have_to_be_uploaded_again', async () => {
    await open({ records: [submittal({ state: 'returned', actions: ['startRevision'] })] });
    await userEvent.click(await screen.findByRole('button', { name: 'Start new revision' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('upload them again');
  });

  it('after_an_approval_is_thrown_away_only_when_confirmed', async () => {
    const { sent } = await open({
      records: [submittal({ state: 'draft', actions: ['discardRevision'] })],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Discard draft' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('The approved revision stays as it is.');
    expect(sent(discardSubmittalRevisionRoute)).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard draft' }));
    expect(sent(discardSubmittalRevisionRoute)).toHaveLength(1);
  });
});

describe('the list of files while one is being checked', () => {
  it('asks_again_without_keeping_an_unattended_session_alive', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { sent } = await open({
      records: [DRAFT],
      files: [attachment({ status: 'quarantined' })],
    });
    await screen.findByText('Being checked');
    await act(() => vi.advanceTimersByTimeAsync(9_000));
    const asked = sent(listAttachmentsRoute).map((options) => options?.isBackground === true);
    expect(asked[0]).toBe(false);
    // Once every four seconds, however many parts of the page show the list.
    expect(asked.slice(1)).toEqual([true, true]);
  });
});
