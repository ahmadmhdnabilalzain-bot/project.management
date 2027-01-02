/** A large site's location field, and what is not sent by itself after a lost connection. */
import {
  correctFormRoute,
  createFormSubmissionRoute,
  searchFormPlacesRoute,
  type RouteContract,
} from '@pm/contracts';
import { onlineManager } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import { fakeForms, submission, SUBMISSION_ID, type FakeForms } from '../../test/fake-forms';
import { renderApp } from '../../test/render-app';

const BASE = `/projects/${TEST_PROJECT.projectId}/forms`;
const PERMISSIONS = [
  'form_submission:view',
  'form_submission:create',
  'form_submission:edit',
  'form_submission:submit',
];
const FAR = {
  id: '0190c7a1-0000-7000-8000-0000000000b9',
  code: 'Z9',
  nameEn: 'Roof plant room',
  nameAr: null,
};

afterEach(() => {
  onlineManager.setOnline(true);
  window.sessionStorage.clear();
});

async function open(path: string, server: FakeForms = {}) {
  const fake = fakeForms(server);
  await renderApp({ path, permissions: PERMISSIONS, apiClient: fake.client });
  const sent = (route: RouteContract) =>
    fake.call.mock.calls.filter(([called]) => called.operationId === route.operationId);
  return { sent };
}

const answering: FakeForms['intercept'] = (route, options) => {
  if (route.operationId !== searchFormPlacesRoute.operationId) return undefined;
  const { q } = options?.query as { q?: string };
  return Promise.resolve({
    status: 200,
    data: { items: q === 'roof' ? [FAR] : [], selected: null, more: false },
  });
};

describe('the places of a large site', () => {
  const large = async () => {
    return open(`${BASE}/${SUBMISSION_ID}`, {
      record: submission({ morePlaces: true }),
      intercept: answering,
    });
  };

  it('are_searched_and_the_choice_stays_when_the_search_changes', async () => {
    const user = userEvent.setup();
    await large();
    const box = await screen.findByRole('searchbox', { name: 'Search for Area' });
    await user.type(box, 'roof{Enter}');
    const field = screen.getByRole('combobox', { name: /Area/ });
    await user.selectOptions(
      field,
      await within(field).findByRole('option', { name: 'Z9 · Roof plant room' }),
    );
    await user.clear(box);
    await user.type(box, 'nothing{Enter}');

    expect(await screen.findByText('No place matches.')).toBeTruthy();
    expect(field).toHaveValue(FAR.id);
    expect(within(field).getByRole('option', { name: 'Z9 · Roof plant room' })).toBeTruthy();
  });

  it('offers_those_loaded_with_the_form_without_a_connection', async () => {
    await large();
    await screen.findByRole('searchbox', { name: 'Search for Area' });
    onlineManager.setOnline(false);
    const user = userEvent.setup();
    await user.type(screen.getByRole('searchbox', { name: 'Search for Area' }), 'roof{Enter}');

    expect(
      await screen.findByText(
        'Places cannot be searched now. Those loaded with the form are offered.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('option', { name: 'B1 · Block 1' })).toBeTruthy();
  });

  it('are_not_searched_where_all_came_with_the_form', async () => {
    const { sent } = await open(`${BASE}/${SUBMISSION_ID}`);
    await screen.findByRole('combobox', { name: /Area/ });
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(sent(searchFormPlacesRoute)).toHaveLength(0);
  });
});

describe('opening a correction without a connection', () => {
  it('says_so_at_once_and_is_not_sent_by_itself_later', async () => {
    const user = userEvent.setup();
    const { sent } = await open(`${BASE}/${SUBMISSION_ID}`, {
      record: submission({ status: 'submitted', revisionNo: 1 }),
      intercept: (route) =>
        route.operationId === correctFormRoute.operationId && !onlineManager.isOnline()
          ? Promise.reject(new Error('no network'))
          : undefined,
    });
    await user.click(await screen.findByRole('button', { name: 'Correct this form' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox'), 'A mistake.');
    onlineManager.setOnline(false);
    await user.click(within(dialog).getByRole('button', { name: 'Open a correction' }));

    expect(await within(dialog).findByText('The form was not opened')).toBeTruthy();
    onlineManager.setOnline(true);
    expect(sent(correctFormRoute)).toHaveLength(1);
  });
});

describe('starting a form without a connection', () => {
  it('is_not_sent_by_itself_once_the_signal_is_back', async () => {
    const user = userEvent.setup();
    const { sent } = await open(`${BASE}/new`, {
      intercept: (route) =>
        route.operationId === createFormSubmissionRoute.operationId && !onlineManager.isOnline()
          ? Promise.reject(new Error('no network'))
          : undefined,
    });
    const choice = await screen.findByRole('button', { name: /Weekly housekeeping/ });
    onlineManager.setOnline(false);
    await user.click(choice);
    expect(await screen.findByText('The form could not be started')).toBeTruthy();

    onlineManager.setOnline(true);
    await waitFor(() => {
      expect(sent(createFormSubmissionRoute)).toHaveLength(1);
    });
  });
});
