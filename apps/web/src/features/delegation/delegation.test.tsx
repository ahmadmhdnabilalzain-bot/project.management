import {
  createWorkflowDelegationRoute,
  listWorkflowDelegationsRoute,
  revokeWorkflowDelegationRoute,
  type RouteContract,
  type WorkflowDelegations,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, CallOptions } from '../../api/client';
import { TEST_PROJECT } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

const PAGE = `/projects/${TEST_PROJECT.projectId}/delegation`;
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const OMAR = { userId: id('000a1'), name: 'Omar Haddad' };
const GIVEN = {
  id: id('000d1'),
  otherUserId: OMAR.userId,
  otherName: OMAR.name,
  startsOn: '2026-12-01',
  endsOn: '2026-12-20',
};
const NONE: WorkflowDelegations = { colleagues: [OMAR], given: [], received: [] };

async function open(
  delegations: WorkflowDelegations = NONE,
  permissions = ['approval_step:delegate'],
  language: 'en' | 'ar' = 'en',
) {
  const call = vi.fn((route: RouteContract, _options: CallOptions = {}) =>
    Promise.resolve(
      route.operationId === listWorkflowDelegationsRoute.operationId
        ? { status: 200, data: delegations }
        : { status: 204, data: undefined },
    ),
  );
  const client = { call, file: () => Promise.reject(new Error('no files')) };
  await renderApp({
    path: PAGE,
    permissions,
    language,
    apiClient: client as unknown as ApiClient,
  });
  const sent = (route: RouteContract) =>
    call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { sent };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the delegation page', () => {
  it('says that nothing is handed over yet', async () => {
    await open();

    expect(await screen.findByText('You have handed your steps to nobody')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Handed to you' })).toBeNull();
  });

  it('offers no hand-over when no colleague is on the project', async () => {
    await open({ ...NONE, colleagues: [] });

    expect(await screen.findByText(/nobody to hand over to/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Hand over my steps' })).toBeNull();
  });

  it('hands ones steps to a colleague, and asks for what is missing', async () => {
    const { sent } = await open();

    await userEvent.click(await screen.findByRole('button', { name: 'Hand over my steps' }));
    const dialog = screen.getByRole('dialog', { name: 'Hand over my steps' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hand over' }));
    expect(dialog).toHaveTextContent('Choose a colleague.');
    expect(dialog).toHaveTextContent('Give the last day.');
    expect(sent(createWorkflowDelegationRoute)).toHaveLength(0);

    await userEvent.selectOptions(within(dialog).getByLabelText(/^Colleague/), OMAR.userId);
    await userEvent.type(within(dialog).getByLabelText(/^Last day/), '2099-01-31');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hand over' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent(createWorkflowDelegationRoute)).toMatchObject([
      { body: { delegateUserId: OMAR.userId, endsOn: '2099-01-31' } },
    ]);
  });

  it('lists what was handed over and received, and ends one of ones own', async () => {
    const received = { ...GIVEN, id: id('000d2'), otherName: 'Lina Saleh' };
    const { sent } = await open({ ...NONE, given: [GIVEN], received: [received] });

    const given = await screen.findByRole('region', { name: 'Handed to colleagues' });
    expect(given).toHaveTextContent('Omar Haddad');
    const handedToMe = screen.getByRole('region', { name: 'Handed to you' });
    expect(handedToMe).toHaveTextContent('Lina Saleh');
    expect(within(handedToMe).queryByRole('button')).toBeNull();

    await userEvent.click(within(given).getByRole('button', { name: 'End now' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'End now' }),
    );

    await waitFor(() => {
      expect(sent(revokeWorkflowDelegationRoute)).toMatchObject([{ params: { id: GIVEN.id } }]);
    });
  });

  it('is not offered to a person who may not delegate', async () => {
    const { sent } = await open(NONE, []);

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'You cannot hand over steps on this project',
      }),
    ).toBeVisible();
    expect(sent(listWorkflowDelegationsRoute)).toHaveLength(0);
  });

  it('reads in Arabic', async () => {
    await open({ ...NONE, given: [GIVEN] }, ['approval_step:delegate'], 'ar');

    expect(await screen.findByRole('heading', { level: 1, name: 'التفويض' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'إنهاء الآن' })).toBeInTheDocument();
  });
});
