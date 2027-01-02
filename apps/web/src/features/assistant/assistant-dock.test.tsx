import { askAssistantRoute, getAssistantStatusRoute, type RouteContract } from '@pm/contracts';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PHONE_QUERY } from '../../components/ui';
import { TEST_PROJECT } from '../../test/fake-api';
import {
  assistantRefusal,
  fakeAssistant,
  type FakeAssistant,
  RECORD_PATH,
  turn,
} from '../../test/fake-assistant';
import { renderApp, type RenderAppOptions } from '../../test/render-app';

const HOME = `/projects/${TEST_PROJECT.projectId}`;
const MAY_ASK = ['ai_assistant:use'];

async function open(server: FakeAssistant = {}, options: Partial<RenderAppOptions> = {}) {
  const assistant = fakeAssistant(server);
  const app = await renderApp({
    path: HOME,
    permissions: MAY_ASK,
    apiClient: assistant.client,
    ...options,
  });
  const sent = (route: RouteContract) =>
    assistant.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, callOptions]) => callOptions);
  return { ...app, sent };
}

const launcher = () => screen.findByRole('button', { name: 'Assistant' });

/** Holds the next answer back until `arrive` is called. */
function delayed(assistant: ReturnType<typeof fakeAssistant>) {
  const answered = assistant.call.getMockImplementation();
  if (answered === undefined) throw new Error('The fake has no implementation.');
  let release: () => void = () => undefined;
  assistant.call.mockImplementationOnce(async (route, options) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return answered(route, options);
  });
  return () => {
    release();
  };
}

async function ask(question: string) {
  await userEvent.type(screen.getByLabelText('Your question'), question);
  await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
}

async function openPanel() {
  await userEvent.click(await launcher());
  return screen.findByRole('dialog', { name: 'Assistant' });
}

describe('the assistant launcher', () => {
  it('is_shown_where_the_assistant_can_be_asked', async () => {
    await open();

    expect(await launcher()).toBeInTheDocument();
  });

  it.each([['not_enabled'], ['statement_pending'], ['budget_exhausted'], ['no_model']] as const)(
    'is_absent_when_the_status_says_%s',
    async (reason) => {
      const { sent, queryClient } = await open({ status: { available: false, reason } });

      await waitFor(() => {
        expect(sent(getAssistantStatusRoute)).toHaveLength(1);
        expect(queryClient.isFetching()).toBe(0);
      });
      expect(screen.queryByRole('button', { name: 'Assistant' })).not.toBeInTheDocument();
    },
  );

  it('asks_nothing_for_a_person_without_the_permission', async () => {
    const { sent } = await open({}, { permissions: [] });

    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('button', { name: 'Assistant' })).not.toBeInTheDocument();
    expect(sent(getAssistantStatusRoute)).toEqual([]);
  });

  it('asks_nothing_where_the_module_is_switched_off', async () => {
    const { sent } = await open({}, { disabledModules: ['assistant'] });

    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('button', { name: 'Assistant' })).not.toBeInTheDocument();
    expect(sent(getAssistantStatusRoute)).toEqual([]);
  });
});

describe('the assistant panel', () => {
  it('answers_with_the_records_their_source_and_a_link', async () => {
    const { sent } = await open();
    const panel = await openPanel();

    await ask('Which blockers are open?');

    const link = await within(panel).findByRole('link', { name: /BLK-0001/ });
    expect(link).toHaveAttribute('href', RECORD_PATH);
    expect(panel).toHaveTextContent('Ceiling not ready');
    expect(panel).toHaveTextContent('Needed by');
    // A day is written as the screens write it, never as the server sends it.
    expect(panel).toHaveTextContent(/1\sFeb\s2027/);
    expect(panel).not.toHaveTextContent('2027-02-01');
    expect(panel).toHaveTextContent('Only the first are listed.');
    expect(sent(askAssistantRoute)[0]?.body).toEqual({ question: 'Which blockers are open?' });
  });

  it('labels_every_answer_as_ai_and_says_what_it_rests_on', async () => {
    await open({ turns: [turn({ question: 'ما العوائق المفتوحة؟' })] });
    const panel = await openPanel();

    await ask('ما العوائق المفتوحة؟');

    const basis = await within(panel).findByText(
      /^Answers use only records you can see in this project, as of .+\. Check the linked records\.$/,
    );
    const label = within(panel).getByText('AI', { selector: 'p' });
    // The screen's words, though the answer beside them is Arabic and right to left.
    for (const words of [label, basis]) expect(words.closest('[lang="ar"]')).toBeNull();
  });

  it('keeps_tab_inside_the_sheet_that_covers_a_phone', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === PHONE_QUERY,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    await open();
    const panel = await openPanel();
    const close = within(panel).getByRole('button', { name: 'Close' });
    const askButton = within(panel).getByRole('button', { name: 'Ask' });
    const user = userEvent.setup();

    askButton.focus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(askButton).toHaveFocus();
    vi.unstubAllGlobals();
  });

  it('answers_in_the_language_of_the_question', async () => {
    await open({ turns: [turn({ question: 'ما العوائق المفتوحة؟' })] });
    const panel = await openPanel();

    await ask('ما العوائق المفتوحة؟');

    expect(await within(panel).findByText('عُرضت الأولى فقط.')).toBeInTheDocument();
    expect(panel).toHaveTextContent('مطلوب بحلول');
    expect(panel).toHaveTextContent(/1\sFeb\s2027/);
  });

  it('continues_the_conversation_and_starts_a_new_one_on_request', async () => {
    const { sent } = await open();
    await openPanel();

    await ask('First');
    await screen.findByRole('link', { name: /BLK-0001/ });
    await ask('Second');
    await waitFor(() => {
      expect(sent(askAssistantRoute)).toHaveLength(2);
    });
    await userEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    expect(screen.queryByRole('link', { name: /BLK-0001/ })).not.toBeInTheDocument();
    await ask('Third');

    await waitFor(() => {
      expect(sent(askAssistantRoute)).toHaveLength(3);
    });
    expect(sent(askAssistantRoute).map((options) => options?.body)).toEqual([
      { question: 'First' },
      { question: 'Second', conversationId: turn().conversationId },
      { question: 'Third' },
    ]);
  });

  it('leaves_a_late_answer_out_of_a_conversation_started_meanwhile', async () => {
    let arrive: () => void = () => undefined;
    const assistant = fakeAssistant();
    const answered =
      assistant.call.getMockImplementation() ?? (() => Promise.reject(new Error('none')));
    await renderApp({ path: HOME, permissions: MAY_ASK, apiClient: assistant.client });
    await openPanel();
    await ask('First');
    await screen.findByRole('link', { name: /BLK-0001/ });
    assistant.call.mockImplementation(async (route, options) => {
      await new Promise<void>((resolve) => {
        arrive = resolve;
      });
      return answered(route, options);
    });

    await ask('Second');
    await userEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    arrive();

    await waitFor(() => {
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('link', { name: /BLK-0001/ })).not.toBeInTheDocument();
  });

  it('says_why_there_is_no_answer_and_keeps_the_question', async () => {
    await open({ turns: [assistantRefusal(422, 'ASSISTANT_BUDGET_EXHAUSTED')] });
    const panel = await openPanel();

    await ask('Which blockers are open?');

    expect(await within(panel).findByRole('alert')).toHaveTextContent(/budget/i);
    expect(screen.getByLabelText('Your question')).toHaveValue('Which blockers are open?');
  });

  it('says_so_when_the_answer_did_not_come', async () => {
    await open({
      turns: [turn({ status: 'unavailable', unavailableReason: 'timeout', answer: undefined })],
    });
    const panel = await openPanel();

    await ask('Which blockers are open?');

    expect(await within(panel).findByText(/took too long/)).toBeInTheDocument();
  });

  it('asks_again_under_a_new_key_once_a_question_was_answered', async () => {
    const unavailable = turn({
      status: 'unavailable',
      unavailableReason: 'timeout',
      answer: undefined,
    });
    const { sent } = await open({ turns: [unavailable, turn()] });
    const panel = await openPanel();

    await ask('Which blockers are open?');
    await within(panel).findByText(/took too long/);
    await userEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    await ask('Which blockers are open?');

    await within(panel).findByRole('link', { name: /BLK-0001/ });
    const [first, second] = sent(askAssistantRoute).map((options) => options?.idempotencyKey);
    expect(second).not.toBe(first);
  });

  it('keeps_the_key_of_a_request_that_failed', async () => {
    const { sent } = await open({ turns: [assistantRefusal(503, 'INTERNAL_ERROR'), turn()] });
    const panel = await openPanel();

    await ask('Which blockers are open?');
    await within(panel).findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));

    await within(panel).findByRole('link', { name: /BLK-0001/ });
    const [first, second] = sent(askAssistantRoute).map((options) => options?.idempotencyKey);
    expect(second).toBe(first);
  });

  it('lets_go_of_the_key_when_the_answer_was_not_kept', async () => {
    const { sent } = await open({
      turns: [assistantRefusal(422, 'ASSISTANT_ANSWER_NOT_KEPT'), turn()],
    });
    const panel = await openPanel();

    await ask('Which blockers are open?');
    expect(await within(panel).findByRole('alert')).toHaveTextContent(/not kept/i);
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));

    await within(panel).findByRole('link', { name: /BLK-0001/ });
    const [first, second] = sent(askAssistantRoute).map((options) => options?.idempotencyKey);
    expect(second).not.toBe(first);
  });

  it('keeps_an_answer_that_arrives_while_the_panel_is_closed', async () => {
    const assistant = fakeAssistant();
    await renderApp({ path: HOME, permissions: MAY_ASK, apiClient: assistant.client });
    await openPanel();
    await waitFor(() => {
      expect(assistant.call).toHaveBeenCalled();
    });
    const arrive = delayed(assistant);

    await ask('Which blockers are open?');
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    arrive();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const panel = await openPanel();

    expect(await within(panel).findByRole('link', { name: /BLK-0001/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Your question')).toHaveValue('');
  });

  it('names_no_conversation_where_nothing_is_kept', async () => {
    const { sent } = await open({ status: { retentionDays: 0 } });
    await openPanel();

    await ask('First');
    await screen.findByRole('link', { name: /BLK-0001/ });
    await ask('Second');

    await waitFor(() => {
      expect(sent(askAssistantRoute)).toHaveLength(2);
    });
    expect(sent(askAssistantRoute)[1]?.body).toEqual({ question: 'Second' });
  });

  it('drops_a_conversation_the_server_no_longer_has', async () => {
    const { sent } = await open({
      turns: [turn(), assistantRefusal(422, 'REFERENCE_INVALID'), turn()],
    });
    const panel = await openPanel();

    await ask('First');
    await screen.findByRole('link', { name: /BLK-0001/ });
    await ask('Second');
    await within(panel).findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));

    await waitFor(() => {
      expect(sent(askAssistantRoute)).toHaveLength(3);
    });
    expect(sent(askAssistantRoute).map((options) => options?.body)).toEqual([
      { question: 'First' },
      { question: 'Second', conversationId: turn().conversationId },
      { question: 'Second' },
    ]);
  });

  it('closes_with_escape_and_gives_the_focus_back', async () => {
    await open();
    await openPanel();

    await userEvent.keyboard('{Escape}');

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(await launcher()).toHaveFocus();
  });

  it('keeps_no_word_of_one_project_when_another_is_opened', async () => {
    const other = {
      ...TEST_PROJECT,
      projectId: '0190c7a1-0000-7000-8000-0000000000f7',
      code: 'P-OTHER',
    };
    const { router } = await open({}, { projects: [TEST_PROJECT, other] });
    // Both projects are visited first: a project already read is shown with no gap between.
    await launcher();
    await act(() => router.navigate({ to: `/projects/${other.projectId}` }));
    await launcher();
    await act(() => router.navigate({ to: HOME }));
    await openPanel();
    await ask('Which blockers are open?');
    await screen.findByRole('link', { name: /BLK-0001/ });
    await userEvent.type(screen.getByLabelText('Your question'), 'a half typed question');

    await act(() => router.navigate({ to: `/projects/${other.projectId}` }));

    // The panel of the first project is gone, and the one opened now holds none of its words.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const panel = await openPanel();
    expect(within(panel).queryByRole('link', { name: /BLK-0001/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Your question')).toHaveValue('');
  });

  it('is_taken_away_once_the_server_refuses_the_status', async () => {
    const assistant = fakeAssistant();
    const answered =
      assistant.call.getMockImplementation() ?? (() => Promise.reject(new Error('none')));
    const { queryClient } = await renderApp({
      path: HOME,
      permissions: MAY_ASK,
      apiClient: assistant.client,
    });
    await launcher();
    assistant.call.mockImplementation((route, options) =>
      route.operationId === getAssistantStatusRoute.operationId
        ? Promise.reject(assistantRefusal(403, 'FORBIDDEN'))
        : answered(route, options),
    );

    await act(() => queryClient.invalidateQueries());

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Assistant' })).not.toBeInTheDocument();
    });
  });

  it('asks_once_while_an_answer_is_on_its_way', async () => {
    const assistant = fakeAssistant();
    await renderApp({ path: HOME, permissions: MAY_ASK, apiClient: assistant.client });
    await openPanel();
    await waitFor(() => {
      expect(assistant.call).toHaveBeenCalled();
    });
    const arrive = delayed(assistant);
    const asked = () =>
      assistant.call.mock.calls.filter(
        ([route]) => route.operationId === askAssistantRoute.operationId,
      );

    await userEvent.type(screen.getByLabelText('Your question'), 'First{Enter}');
    await userEvent.type(screen.getByLabelText('Your question'), '{Enter}');

    expect(asked()).toHaveLength(1);
    arrive();
    await screen.findByRole('link', { name: /BLK-0001/ });
    expect(asked()).toHaveLength(1);
  });
});
