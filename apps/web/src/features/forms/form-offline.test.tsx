/** On site: no signal while saving, and answers that change while the signature is asked for. */
import {
  createFormSignatureChallengeRoute,
  saveFormValuesRoute,
  submitFormRoute,
  type RouteContract,
} from '@pm/contracts';
import { onlineManager } from '@tanstack/react-query';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors';
import { TEST_PROJECT } from '../../test/fake-api';
import { fakeForms, SUBMISSION_ID, type FakeForms } from '../../test/fake-forms';
import { renderApp } from '../../test/render-app';

const FORM = `/projects/${TEST_PROJECT.projectId}/forms/${SUBMISSION_ID}`;
const PERMISSIONS = ['form_submission:view', 'form_submission:edit', 'form_submission:submit'];

afterEach(() => {
  onlineManager.setOnline(true);
  window.sessionStorage.clear();
});

async function open(server: FakeForms = {}) {
  const fake = fakeForms(server);
  await renderApp({ path: FORM, permissions: PERMISSIONS, apiClient: fake.client });
  const sent = (route: RouteContract) =>
    fake.call.mock.calls.filter(([called]) => called.operationId === route.operationId);
  return { sent };
}

const noNetwork = () =>
  Promise.reject(
    new ApiError({ code: 'API_NETWORK_ERROR', message: 'x', operation: 'saveFormValues' }),
  );

describe('saving without a connection', () => {
  it('says_so_at_once_keeps_the_buttons_and_sends_again_when_asked', async () => {
    const user = userEvent.setup();
    let isCut = true;
    const { sent } = await open({
      intercept: (route) =>
        route.operationId === saveFormValuesRoute.operationId && isCut ? noNetwork() : undefined,
    });
    await user.click(await screen.findByRole('radio', { name: 'No' }));
    await user.type(screen.getByRole('textbox', { name: 'Note' }), 'Blocked');
    onlineManager.setOnline(false);
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    const bar = screen.getByRole('region', { name: 'Save and submit' });
    expect(
      await within(bar).findByText('No connection. Your answers are kept on this device.'),
    ).toBeTruthy();
    for (const name of ['Save draft', 'Sign and submit']) {
      expect(screen.getByRole('button', { name })).toBeEnabled();
    }
    // Nothing is sent by itself: only on the person's word.
    isCut = false;
    onlineManager.setOnline(true);
    expect(sent(saveFormValuesRoute)).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Draft saved')).toBeTruthy();
  });
});

describe('answers that change while the signature is asked for', () => {
  it('are_not_signed', async () => {
    const user = userEvent.setup();
    const { sent } = await open();
    await user.click(await screen.findByRole('radio', { name: 'No' }));
    await user.type(screen.getByRole('textbox', { name: 'Note' }), 'Blocked');
    await user.click(screen.getByRole('button', { name: 'Sign and submit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign and submit' });
    await user.type(within(dialog).getByRole('textbox'), 'Dev User');
    // A change that lands behind the dialog, as a late photo or another input does.
    await user.type(screen.getByRole('textbox', { name: 'Note' }), ' by pipes');
    await user.click(within(dialog).getByRole('button', { name: 'Sign' }));

    expect(await screen.findByText('The answers changed. Check them and sign again.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent(submitFormRoute)).toHaveLength(0);
  });
});

// With the library's own 'online' mode these would wait for the signal and send themselves later.
describe('signing without a connection', () => {
  const NO_SIGNAL = 'No connection. Your answers are kept on this device.';

  it('is_refused_at_once_when_the_signature_is_asked_for', async () => {
    const user = userEvent.setup();
    const { sent } = await open({
      intercept: (route) =>
        route.operationId === createFormSignatureChallengeRoute.operationId
          ? noNetwork()
          : undefined,
    });
    const review = await screen.findByRole('button', { name: 'Sign and submit' });
    onlineManager.setOnline(false);
    await user.click(review);

    const bar = screen.getByRole('region', { name: 'Save and submit' });
    expect(await within(bar).findByText(NO_SIGNAL)).toBeTruthy();
    expect(sent(createFormSignatureChallengeRoute)).toHaveLength(1);
  });

  it('says_at_once_that_nothing_was_signed', async () => {
    const user = userEvent.setup();
    const { sent } = await open({
      intercept: (route) =>
        route.operationId === submitFormRoute.operationId ? noNetwork() : undefined,
    });
    await user.click(await screen.findByRole('button', { name: 'Sign and submit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign and submit' });
    await user.type(within(dialog).getByRole('textbox'), 'Dev User');
    onlineManager.setOnline(false);
    await user.click(within(dialog).getByRole('button', { name: 'Sign' }));

    expect(await within(dialog).findByText('Nothing was signed')).toBeTruthy();
    expect(sent(submitFormRoute)).toHaveLength(1);
  });
});
