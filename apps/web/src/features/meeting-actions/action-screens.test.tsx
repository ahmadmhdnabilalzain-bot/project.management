import {
  listMeetingActionsRoute,
  recordActionCheckRoute,
  reportActionDoneRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Language } from '../../i18n/resources';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import {
  actionDetail,
  actionItem,
  fakeMeetingActions,
  type FakeMeetingActions,
} from '../../test/fake-meeting-actions';
import { renderApp } from '../../test/render-app';

const LIST = `/projects/${TEST_PROJECT.projectId}/meeting-actions`;
const ONE = `${LIST}/${actionItem().id}`;

async function open(path: string, server: FakeMeetingActions = {}, language: Language = 'en') {
  const actions = fakeMeetingActions(server);
  const app = await renderApp({
    path,
    language,
    permissions: ['meeting_action:view'],
    apiClient: actions.client,
  });
  const sent = (route: RouteContract) =>
    actions.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

describe('the actions page', () => {
  it.each([
    ['', { side: 'do', open: 'true' }],
    ['?view=check', { side: 'check', open: 'true' }],
    ['?view=flagged', { flagged: 'true' }],
    ['?view=all', {}],
  ])('asks for what the tab "%s" shows', async (search, query) => {
    const { sent } = await open(`${LIST}${search}`);

    const row = await screen.findByRole('row', { name: /method statement/ });

    expect(row.textContent).toContain('Gulf Build');
    expect(sent(listMeetingActionsRoute)[0]?.query).toMatchObject(query);
    expect(await seriousViolations()).toEqual([]);
  });

  it('says what is empty on each tab', async () => {
    await open(`${LIST}?view=check`, { items: [] });

    expect(await screen.findByRole('heading', { name: 'Nothing to check' })).toBeDefined();
  });

  it('reads in Arabic with the Arabic text of the action', async () => {
    await open(LIST, {}, 'ar');

    expect(await screen.findByRole('row', { name: /إرسال بيان طريقة العمل/ })).toBeDefined();
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('the page of one action', () => {
  const dialog = async (step: string) => {
    await userEvent.click(await screen.findByRole('button', { name: step }));
    return within(screen.getByRole('dialog'));
  };

  it('offers only what the server says the caller may do', async () => {
    await open(ONE, { detail: actionDetail({ actions: [] }) });

    expect(await screen.findByText('Dana Checker')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Record a check' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Report done' })).toBeNull();
  });

  it('records what was found with the next day, on the version that was read', async () => {
    const { sent } = await open(ONE);
    const form = await dialog('Record a check');

    await userEvent.click(form.getByRole('button', { name: 'Send' }));
    expect(form.getByText('Choose what you found.')).toBeDefined();
    expect(sent(recordActionCheckRoute)).toEqual([]);

    await userEvent.selectOptions(form.getByRole('combobox'), 'partly');
    await userEvent.type(form.getByRole('textbox', { name: /Note/ }), 'Half of it');
    await userEvent.type(form.getByLabelText('Check again on'), '2099-01-01');
    expect(await seriousViolations()).toEqual([]);
    await userEvent.click(form.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent(recordActionCheckRoute)[0]).toMatchObject({
      ifMatch: 4,
      body: { result: 'partly', note: 'Half of it', nextCheckOn: '2099-01-01', meetingId: null },
    });
  });

  it('accepts what was reported done without a word, and asks for no next day', async () => {
    const { sent } = await open(ONE, { detail: actionDetail({ status: 'reported_done' }) });
    const form = await dialog('Record a check');

    await userEvent.selectOptions(form.getByRole('combobox'), 'done');
    expect(form.queryByLabelText('Check again on')).toBeNull();
    await userEvent.click(form.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(sent(recordActionCheckRoute)[0]).toMatchObject({
        body: { result: 'done', note: null, nextCheckOn: null },
      });
    });
  });

  it('reports done with a note', async () => {
    const { sent } = await open(ONE, { detail: actionDetail({ actions: ['reportDone'] }) });
    const form = await dialog('Report done');

    await userEvent.type(form.getByRole('textbox', { name: /Note/ }), 'Sent today');
    await userEvent.click(form.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(sent(reportActionDoneRoute)[0]).toMatchObject({ body: { note: 'Sent today' } });
    });
  });

  it('keeps what was typed when the action moved meanwhile', async () => {
    await open(ONE, { refuses: refusal(409, 'STALE_VERSION', 'recordActionCheck') });
    const form = await dialog('Record a check');

    await userEvent.selectOptions(form.getByRole('combobox'), 'not_done');
    await userEvent.type(form.getByRole('textbox', { name: /Note/ }), 'Nothing there');
    await userEvent.click(form.getByRole('button', { name: 'Send' }));

    expect(await form.findByRole('button', { name: 'Send on what is shown' })).toBeDefined();
    expect(form.getByRole('textbox', { name: /Note/ })).toHaveProperty('value', 'Nothing there');
  });
});
