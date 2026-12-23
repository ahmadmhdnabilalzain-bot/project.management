import { getSubmittalRoute, recallSubmittalRoute, type RouteContract } from '@pm/contracts';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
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
type Copy = Parameters<typeof namedFile>[2];

const draft = (copy: Copy) =>
  submittal({
    state: 'draft',
    ref: null,
    reviewSteps: [],
    actions: ['edit', 'submit'],
    files: [namedFile(SHEET.id, 'datasheet', copy)],
  });

async function open(server: FakeSubmittals, language?: 'ar') {
  // The same object, so that a test can change what the server holds afterwards.
  server.files ??= [SHEET];
  const submittals = fakeSubmittals(server);
  await renderApp({
    path: RECORD,
    permissions: ['submittal:view'],
    apiClient: submittals.client,
    ...(language ? { language } : {}),
  });
  const sent = (route: RouteContract) =>
    submittals.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { sent };
}

async function files(): Promise<HTMLElement> {
  const card = (await screen.findByRole('heading', { level: 2, name: 'Files' })).parentElement;
  if (!card) throw new Error('The files card has no body.');
  return card;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the copy for review on the files card', () => {
  it.each([
    ['being made', { copyState: 'pending' }, 'Being prepared for review'],
    ['made', { copyState: 'ready' }, 'Ready'],
    ['not needed', { copyState: 'not_needed' }, 'Ready'],
  ] as const)('says_a_clean_file_is_%s', async (_, copy, words) => {
    await open({ records: [draft(copy)] });
    expect(await within(await files()).findByText(words)).toBeVisible();
  });

  it('says_the_safety_check_first_and_why_it_refused_the_file', async () => {
    await open({
      records: [draft({ copyState: 'pending' })],
      files: [attachment({ status: 'scan_failed', refusalReason: 'encrypted' })],
    });
    const card = await files();
    expect(await within(card).findByText('Refused')).toBeVisible();
    expect(card).not.toHaveTextContent('Being prepared for review');
  });

  it('gives_the_reason_of_a_refusal_when_the_answer_holds_it', async () => {
    await open({
      records: [draft({ copyState: 'refused', copyFailureCode: 'SOURCE_ENCRYPTED' })],
    });
    const card = await files();
    expect(await within(card).findByText('Cannot be prepared for review')).toBeVisible();
    expect(card).toHaveTextContent('Remove its password');
  });

  it('says_only_that_it_is_refused_to_another_company', async () => {
    await open({ records: [draft({ copyState: 'refused' })] });
    const card = await files();
    expect(await within(card).findByText('Cannot be prepared for review')).toBeVisible();
    expect(card).not.toHaveTextContent('password');
  });
});

describe('submit explains itself before it is pressed', () => {
  it.each([
    ['pending', /still being prepared for review/i],
    ['refused', /cannot be prepared for review\. replace it/i],
  ] as const)('while_a_copy_is_%s', async (copyState, words) => {
    await open({ records: [draft({ copyState })] });
    const why = await screen.findByText(words);
    expect(screen.getByRole('button', { name: 'Submit' })).toHaveAccessibleDescription(
      why.textContent,
    );
  });

  it('says_nothing_once_every_copy_is_made', async () => {
    await open({ records: [draft({ copyState: 'ready' })] });
    await screen.findByRole('button', { name: 'Submit' });
    expect(screen.getByRole('button', { name: 'Submit' })).not.toHaveAccessibleDescription();
  });
});

describe('while a copy is being made', () => {
  it('reads_the_record_again_without_keeping_an_unattended_session_alive', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server: FakeSubmittals = { records: [draft({ copyState: 'pending' })] };
    const { sent } = await open(server);
    await screen.findByText('Being prepared for review');
    server.records = [draft({ copyState: 'ready' })];
    await act(() => vi.advanceTimersByTimeAsync(9_000));
    expect(await screen.findByText('Ready')).toBeVisible();
    const card = await files();
    expect(within(card).getByRole('status')).toHaveTextContent('Data sheet: Ready');
    const asked = sent(getSubmittalRoute).map((options) => options?.isBackground === true);
    // Once more, by the timer, and no more once the copy is made.
    expect(asked).toEqual([false, true]);
  });
});

describe('the change of a copy’s state', () => {
  it('is_announced_when_the_copy_is_refused', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server: FakeSubmittals = { records: [draft({ copyState: 'pending' })] };
    await open(server);
    await screen.findByText('Being prepared for review');
    expect(within(await files()).getByRole('status')).toBeEmptyDOMElement();
    server.records = [draft({ copyState: 'refused' })];
    await act(() => vi.advanceTimersByTimeAsync(9_000));
    await screen.findByText('Cannot be prepared for review');
    expect(within(await files()).getByRole('status')).toHaveTextContent(
      'Data sheet: Cannot be prepared for review',
    );
  });
});

describe('the work package on the record', () => {
  const workPackage = { code: 'ST-2', nameEn: 'Structure', nameAr: 'الهيكل', parents: [] };

  it.each([
    ['en', 'Work package', 'ST-2 · Structure'],
    ['ar', 'حزمة العمل', 'ST-2 · الهيكل'],
  ] as const)('is_named_in_%s', async (language, term, name) => {
    await open({ records: [submittal({ workPackage })] }, language === 'ar' ? 'ar' : undefined);
    const row = (await screen.findByText(term)).nextElementSibling;
    expect(row).toHaveTextContent(name);
    // Read in the reader's direction, although it starts with a Latin code.
    expect(row?.querySelector('bdi')).toHaveAttribute('dir', language === 'ar' ? 'rtl' : 'ltr');
  });
});

describe('a recall that is no longer possible', () => {
  it('says_what_can_be_done_instead', async () => {
    await open({
      records: [submittal({ actions: ['recall'] })],
      failOnce: {
        [recallSubmittalRoute.operationId]: [
          refusal(422, 'RECALL_NOT_ALLOWED', recallSubmittalRoute.operationId),
        ],
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Recall' }));
    const dialog = screen.getByRole('dialog', { name: 'Recall' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Recall' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      /withdraw it and send a new revision/i,
    );
  });
});
