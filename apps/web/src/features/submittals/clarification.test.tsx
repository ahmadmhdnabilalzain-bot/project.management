import {
  answerSubmittalClarificationRoute,
  askStepClarificationRoute,
  type RouteContract,
  type SubmittalDetail,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import { fakeSubmittals, reviewStep, submittal } from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';

// The viewer draws on a canvas with a worker; these tests are about everything round it.
vi.mock('../document-control/sheet-viewer', () => ({ SheetViewer: () => null }));

const RECORD = `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${submittal().id}`;
const QUESTION = 'Which slip class does the data sheet claim?';
const ANSWER = 'Class R10, on page 3.';
const ASKED = { askedAt: '2026-12-14T06:00:00.000Z', question: QUESTION };
const AWAITING = { awaitingSince: ASKED.askedAt };
const OPEN_QUESTION = { ...ASKED, answeredAt: null, answer: null };

async function open(record: SubmittalDetail) {
  const submittals = fakeSubmittals({ records: [record] });
  await renderApp({
    path: RECORD,
    permissions: ['submittal:view'],
    apiClient: submittals.client,
  });
  await screen.findByRole('heading', { level: 1 });
  const sent = (route: RouteContract) =>
    submittals.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { sent };
}

const withStep = (changes: Parameters<typeof reviewStep>[0]) =>
  submittal({ reviewSteps: [reviewStep(changes)] });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a question to the submitter on the record', () => {
  it('shows nothing when none is asked and none may be', async () => {
    await open(withStep({}));

    expect(screen.queryByRole('region', { name: 'Question to the submitter' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ask a question' })).toBeNull();
  });

  it('is asked in a dialog, against the version the reviewer saw', async () => {
    const { sent } = await open(withStep({ mayAsk: true }));

    await userEvent.click(await screen.findByRole('button', { name: 'Ask a question' }));
    const dialog = screen.getByRole('dialog', { name: 'Ask a question' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send question' }));
    expect(dialog).toHaveTextContent('Write the question first.');
    expect(sent(askStepClarificationRoute)).toHaveLength(0);

    await userEvent.type(within(dialog).getByLabelText(/^Your question/), QUESTION);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send question' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent(askStepClarificationRoute)).toMatchObject([
      { body: { question: QUESTION }, ifMatch: 3, params: { stepId: reviewStep().stepId } },
    ]);
  });

  it('is answered on the record by the submitting company', async () => {
    const { sent } = await open(
      withStep({ ...AWAITING, mayAnswer: true, clarifications: [OPEN_QUESTION] }),
    );

    const card = await screen.findByRole('region', { name: 'Question to the submitter' });
    expect(card).toHaveTextContent(QUESTION);
    await userEvent.type(within(card).getByLabelText(/^Your answer/), ANSWER);
    await userEvent.click(within(card).getByRole('button', { name: 'Send answer' }));

    await waitFor(() => {
      expect(sent(answerSubmittalClarificationRoute)).toMatchObject([
        { body: { stepId: reviewStep().stepId, answer: ANSWER } },
      ]);
    });
  });

  it('says on the turn line that the review days are stopped', async () => {
    await open(withStep({ ...AWAITING }));

    expect(await screen.findByText(/review days are stopped/)).toBeInTheDocument();
    expect(screen.queryByText(/days left/)).toBeNull();
    // A company outside the two is told no words, so there is no card.
    expect(screen.queryByRole('region', { name: 'Question to the submitter' })).toBeNull();
  });

  it('keeps question and answer on the record afterwards', async () => {
    const answered = { ...ASKED, answeredAt: '2026-12-15T06:00:00.000Z', answer: ANSWER };
    await open(withStep({ clarifications: [answered] }));

    const card = await screen.findByRole('region', { name: 'Question to the submitter' });
    expect(card).toHaveTextContent(QUESTION);
    expect(card).toHaveTextContent(ANSWER);
    expect(within(card).queryByRole('button')).toBeNull();
  });
});
