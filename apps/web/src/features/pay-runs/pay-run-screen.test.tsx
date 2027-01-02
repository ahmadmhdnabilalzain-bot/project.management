import type { PayRunPage } from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient, CallOptions } from '../../api/client';
import { seriousViolations } from '../../test/axe';
import { refusal, testUser } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

const run = (changes: Partial<PayRunPage> = {}): PayRunPage => ({
  month: '2027-01',
  status: 'in_review',
  rowVersion: 3,
  rulesVerified: false,
  returnReason: null,
  lineCount: 1,
  blockedCount: 0,
  actions: { calculate: false, submit: false, approve: true, return: true },
  lines: [
    {
      workerId: '0190c7a1-0000-7000-8000-0000000000a1',
      fullName: 'Amal',
      status: 'ready',
      figures: {
        blockers: [],
        warnings: ['daily_overtime'],
        parts: [],
        grossFils: 250_000,
        deductionFils: 0,
        netFils: 250_000,
      },
    },
  ],
  page: { limit: 50, nextCursor: null },
  ...changes,
});

async function open(
  answer: PayRunPage | number | ((options?: CallOptions) => PayRunPage),
  permissions = ['payroll:view'],
) {
  const call = vi.fn<(route: { operationId: string }, options?: CallOptions) => Promise<unknown>>(
    (route, options) =>
      typeof answer === 'number'
        ? Promise.reject(refusal(answer, 'NOT_FOUND', route.operationId))
        : Promise.resolve({
            data: typeof answer === 'function' ? answer(options) : answer,
            status: 200,
          }),
  );
  const client: ApiClient = {
    call: call as unknown as ApiClient['call'],
    file: () => Promise.reject(new Error('no files here')),
  };
  await renderApp({
    path: '/company/pay-runs',
    language: 'en',
    apiClient: client,
    user: testUser({ companyPermissions: permissions }),
  });
  return call;
}

describe('the pay run page', () => {
  it('shows the lines with their figures and what to look at', async () => {
    await open(run());

    const table = within(await screen.findByRole('table', { name: 'People in this run' }));
    expect(table.getByText('Amal')).toBeVisible();
    expect(table.getByText('Daily overtime limit')).toBeVisible();
    expect(screen.getByText('With finance')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Hand to finance' })).toBeNull();
    expect(await seriousViolations()).toEqual([]);
  });

  it('approves the version it showed', async () => {
    const call = await open(run());

    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));

    await waitFor(() => {
      expect(call.mock.calls.find(([route]) => route.operationId === 'approvePayRun')?.[1]).toEqual(
        expect.objectContaining({ ifMatch: 3 }),
      );
    });
  });

  it('reads every page again when the run changed between two of them', async () => {
    const page = { limit: 1, nextCursor: '0190c7a1-0000-7000-8000-0000000000a1' };
    let version = 3;
    const call = await open((options) =>
      options?.query?.['cursor'] === undefined
        ? run({ rowVersion: version, page })
        : run({ rowVersion: (version = 4), lines: [] }),
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Show more people' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));

    await waitFor(() => {
      expect(call.mock.calls.find(([route]) => route.operationId === 'approvePayRun')?.[1]).toEqual(
        expect.objectContaining({ ifMatch: 4 }),
      );
    });
  });

  it('sends a run back only with a reason', async () => {
    const call = await open(run());
    await userEvent.click(await screen.findByRole('button', { name: 'Send back' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('button', { name: 'Send back' })).toBeDisabled();

    await userEvent.type(dialog.getByRole('textbox'), 'Check the days');
    await userEvent.click(dialog.getByRole('button', { name: 'Send back' }));

    await waitFor(() => {
      expect(call.mock.calls.find(([route]) => route.operationId === 'returnPayRun')?.[1]).toEqual(
        expect.objectContaining({ ifMatch: 3, body: { reason: 'Check the days' } }),
      );
    });
  });

  it('calculates a month that has no run, with the Ramadan dates typed', async () => {
    const call = await open(404, ['payroll:view', 'payroll:prepare']);

    await userEvent.click(await screen.findByRole('button', { name: 'Calculate' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.type(dialog.getByLabelText('Ramadan from'), '2027-02-08');
    await userEvent.click(dialog.getByRole('button', { name: 'Calculate' }));
    expect(dialog.getByText(/Enter both dates/)).toBeVisible();
    await userEvent.type(dialog.getByLabelText('Ramadan to'), '2027-02-28');
    await userEvent.click(dialog.getByRole('button', { name: 'Calculate' }));

    await waitFor(() => {
      expect(
        call.mock.calls.find(([route]) => route.operationId === 'calculatePayRun')?.[1]?.body,
      ).toEqual({ ramadan: [{ from: '2027-02-08', to: '2027-02-28' }], expectedRowVersion: null });
    });
  });

  it('says there is no run where the server finds none', async () => {
    await open(404);

    expect(await screen.findByText('There is no pay run for this month.')).toBeVisible();
  });

  it('is not there for a person without the permission', async () => {
    const call = await open(run(), []);

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
    expect(call.mock.calls.filter(([route]) => route.operationId === 'getPayRun')).toEqual([]);
  });
});
