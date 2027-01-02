import type { PayPerson, PayProfilePage } from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient, CallOptions } from '../../api/client';
import { seriousViolations } from '../../test/axe';
import { testUser } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

const WORKER = '0190c7a1-0000-7000-8000-0000000000a1';

const amal: PayPerson = { workerId: WORKER, fullName: 'Amal', profile: null };

const page = (mayEdit: boolean): PayProfilePage => ({
  items: [amal],
  nextCursor: null,
  mayEdit,
});

async function open(answer: PayProfilePage, permissions = ['payroll:view']) {
  const call = vi.fn<(route: { operationId: string }, options?: CallOptions) => Promise<unknown>>(
    (route) =>
      Promise.resolve({
        data: route.operationId === 'listPayProfiles' ? answer : amal,
        status: 200,
      }),
  );
  const client: ApiClient = {
    call: call as unknown as ApiClient['call'],
    file: () => Promise.reject(new Error('no files here')),
  };
  await renderApp({
    path: '/company/pay-terms',
    language: 'en',
    apiClient: client,
    user: testUser({ companyPermissions: permissions }),
  });
  return call;
}

const saved = (call: Awaited<ReturnType<typeof open>>) =>
  call.mock.calls.find(([route]) => route.operationId === 'savePayProfile')?.[1];

describe('the pay terms page', () => {
  it('adds the terms of a worker, amounts as whole fils', async () => {
    const call = await open(page(true), ['payroll:view', 'payroll:prepare']);

    await userEvent.click(await screen.findByRole('button', { name: 'Add pay terms for Amal' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.type(dialog.getByRole('textbox', { name: /Basic salary/ }), '3000.50');
    await userEvent.type(dialog.getByLabelText(/First day of work/), '2026-03-01');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(saved(call)).toEqual(
        expect.objectContaining({
          params: expect.objectContaining({ workerId: WORKER }) as unknown,
          body: expect.objectContaining({
            wage: { basicFils: 300_050, allowancesFils: {} },
            expectedRevision: null,
          }) as unknown,
        }),
      );
    });
  });

  it('sends nothing while a field is wrong, and says which', async () => {
    const call = await open(page(true));

    await userEvent.click(await screen.findByRole('button', { name: 'Add pay terms for Amal' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Enter an amount above zero.')).toBeVisible();
    expect(screen.getByText('Enter the first day.')).toBeVisible();
    expect(saved(call)).toBeUndefined();
  });

  it('offers no change to a reader, and passes the accessibility check', async () => {
    await open(page(false));

    expect(await screen.findByText('Not entered')).toBeVisible();
    expect(screen.queryByRole('button', { name: /pay terms/i })).toBeNull();
    expect(await seriousViolations()).toEqual([]);
  });

  it('is not there for a person without the permission', async () => {
    const call = await open(page(false), []);

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeVisible();
    expect(call.mock.calls.filter(([route]) => route.operationId === 'listPayProfiles')).toEqual(
      [],
    );
  });
});
