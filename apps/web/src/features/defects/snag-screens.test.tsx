import {
  snagChoicesSchema,
  snagDetailSchema,
  snagSummarySchema,
  type RouteContract,
  type SnagDetail,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../api/client';
import { ApiError } from '../../api/errors';
import { seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-api';
import { MAINS, ROUND, SNAG_CHOICES, snag, snagRow, SUB } from '../../test/fake-snags';
import { renderApp } from '../../test/render-app';

const LIST = `/projects/${TEST_PROJECT.projectId}/snags`;
const ONE = `${LIST}/${snag().id}`;

interface Options {
  readonly rows?: readonly SnagDetail[];
  readonly canLog?: boolean;
  readonly refuse?: ApiError;
}

function server(record: SnagDetail = snag(), options: Options = {}) {
  const { rows = [record], canLog = true, refuse } = options;
  const call = vi.fn((route: RouteContract, _options?: unknown) => {
    const answers: Readonly<Record<string, unknown>> = {
      listSnags: { items: rows.map(snagRow), nextCursor: null },
      listSnagLists: { items: [ROUND] },
      getSnagChoices: canLog
        ? SNAG_CHOICES
        : { ...SNAG_CHOICES, canLog, locations: [], companies: [], mainContractors: [] },
      getSnagBurndown: { days: [{ day: '2027-01-01', open: 3, logged: 3 }] },
      getSnag: record,
      listAttachments: { items: [], nextCursor: null },
    };
    const answer = answers[route.operationId];
    if (answer === undefined && refuse) return Promise.reject(refuse);
    return Promise.resolve({ status: 200, data: answer ?? record });
  });
  return { client: { call } as unknown as ApiClient, call };
}

const sent = (call: ReturnType<typeof server>['call'], operation: string) =>
  call.mock.calls
    .filter(([route]) => route.operationId === operation)
    .map(([, options]) => options);

const pick = async (
  user: ReturnType<typeof userEvent.setup>,
  within_: HTMLElement,
  label: string,
  option: string | RegExp,
) => {
  const select = within(within_).getByLabelText(label);
  await user.selectOptions(select, within(select).getByRole('option', { name: option }));
};

describe('the fake snags', () => {
  it('are_what_the_contract_says', () => {
    snagDetailSchema.strict().parse(snag());
    snagSummarySchema.strict().parse(snagRow(snag()));
    snagChoicesSchema.strict().parse(SNAG_CHOICES);
  });
});

describe('the snag list', () => {
  it('shows_each_snag_with_its_place_and_state', async () => {
    await renderApp({ path: LIST, apiClient: server().client });
    const link = await screen.findByRole('link', { name: 'TWR-SNG-0007' });
    expect(link).toBeInTheDocument();
    expect(screen.getByText('Cracked tile at the lift lobby')).toBeInTheDocument();
    expect(screen.getByText('Not assigned')).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('offers_no_new_snag_to_who_may_not_log', async () => {
    await renderApp({ path: LIST, apiClient: server(snag(), { canLog: false }).client });
    await screen.findByRole('link', { name: 'TWR-SNG-0007' });
    expect(screen.queryByRole('button', { name: 'Log a snag' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New round' })).not.toBeInTheDocument();
  });

  it('asks_by_round_and_state_and_shows_the_burn_down_of_a_round', async () => {
    const user = userEvent.setup();
    const { client, call } = server();
    await renderApp({ path: LIST, apiClient: client });
    await screen.findByRole('link', { name: 'TWR-SNG-0007' });
    await pick(user, document.body, 'Round', 'First round');
    await pick(user, document.body, 'Status', 'Assigned');
    await waitFor(() => {
      expect(sent(call, 'listSnags').at(-1)).toMatchObject({
        query: { snagListId: ROUND.id, status: 'assigned' },
      });
    });
    expect(await screen.findByText('Open snags by day')).toBeInTheDocument();
  });

  it('logs_a_snag_only_once_everything_needed_is_given', async () => {
    const user = userEvent.setup();
    const { client, call } = server(snag(), { rows: [] });
    await renderApp({ path: LIST, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Log a snag' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save snag' }));
    expect(sent(call, 'createSnag')).toHaveLength(0);
    await pick(user, dialog, 'Round', 'First round');
    await user.click(within(dialog).getByRole('button', { name: 'Save snag' }));
    expect(sent(call, 'createSnag')).toHaveLength(0);
    await user.type(within(dialog).getByLabelText('What is wrong'), 'Loose handrail');
    await pick(user, dialog, 'Discipline', /Mechanical|MEP/);
    await pick(user, dialog, 'Place', /Level 5/);
    await user.click(within(dialog).getByRole('button', { name: 'Save snag' }));
    await waitFor(() => {
      expect(sent(call, 'createSnag')[0]).toMatchObject({
        body: {
          snagListId: ROUND.id,
          title: 'Loose handrail',
          disciplineCode: 'MEP',
          priority: 2,
          criticality: 'normal',
          lang: 'en',
        },
      });
    });
  });

  it('is_read_in_arabic', async () => {
    await renderApp({ path: LIST, language: 'ar', apiClient: server().client });
    expect(await screen.findByText('الطابق الخامس')).toBeInTheDocument();
    expect(screen.getByText('L05')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ملاحظات التشطيب');
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('one snag', () => {
  it('asks_which_main_contractor_repairs_for_a_company_without_a_sign_in', async () => {
    const user = userEvent.setup();
    const { client, call } = server(snag({ actions: ['assign'] }));
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Assign' }));
    const dialog = screen.getByRole('dialog');
    await pick(user, dialog, 'Company whose work it is', SUB.nameEn);
    await user.click(within(dialog).getByRole('button', { name: 'Assign' }));
    expect(sent(call, 'assignSnag')).toHaveLength(0);
    await pick(user, dialog, 'Main contractor that repairs it', 'Coast Build');
    await user.click(within(dialog).getByRole('button', { name: 'Assign' }));
    await waitFor(() => {
      expect(sent(call, 'assignSnag')[0]).toMatchObject({
        ifMatch: 1,
        body: { assignedOrgId: SUB.id, fixingOrgId: MAINS[1]?.id },
      });
    });
  });

  it('waives_only_with_a_reason', async () => {
    const user = userEvent.setup();
    const { client, call } = server(snag({ actions: ['waive'] }));
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Waive' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Waive snag' }));
    expect(sent(call, 'waiveSnag')).toHaveLength(0);
    await user.type(
      within(dialog).getByLabelText('Why it is accepted as it is'),
      'Hidden by the ceiling.',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Waive snag' }));
    await waitFor(() => {
      expect(sent(call, 'waiveSnag')[0]).toMatchObject({
        ifMatch: 1,
        body: { reason: 'Hidden by the ceiling.' },
      });
    });
  });

  it('shows_a_waived_snag_as_the_clients_decision_not_a_repair', async () => {
    const waived = snag({
      status: 'waived',
      waivedAt: '2026-03-02T08:00:00.000Z',
      waivedReason: 'Hidden by the ceiling.',
    });
    await renderApp({ path: ONE, apiClient: server(waived).client });
    expect(await screen.findByText('Hidden by the ceiling.')).toBeInTheDocument();
    expect(screen.getByText(/Waived by the client on/)).toBeInTheDocument();
    expect(screen.queryByText('Repaired')).not.toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('shows_why_a_repair_came_back', async () => {
    const returned = snag({
      history: [
        {
          from: 'rectified',
          to: 'open',
          at: '2027-01-02T08:00:00.000Z',
          comment: 'The joint is still open.',
        },
      ],
    });
    await renderApp({ path: ONE, apiClient: server(returned).client });
    expect(await screen.findByText('The joint is still open.')).toBeInTheDocument();
  });

  it('offers_only_what_the_server_says_the_reader_may_do', async () => {
    await renderApp({ path: ONE, apiClient: server().client });
    // The photos load with the choices: what they would offer has had its chance to show.
    await screen.findByText('No photos yet');
    for (const name of ['Change', 'Assign', 'Report repaired', 'Accept']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(await seriousViolations()).toEqual([]);
  });

  it('reports_a_repair_and_says_why_it_is_refused', async () => {
    const user = userEvent.setup();
    const refuse = new ApiError({
      code: 'SNAG_RECTIFICATION_PHOTO_REQUIRED',
      message: 'No photo.',
      operation: 'decideWorkflowStep',
      status: 422,
    });
    const step = { stepId: '0190c7a1-0000-7000-8000-000000000599', rowVersion: 4 };
    const { client, call } = server(snag({ status: 'assigned', openStep: step }), { refuse });
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Report repaired' }));
    expect(
      await screen.findByText('Add a photo of the repair, taken after the snag was assigned.'),
    ).toBeInTheDocument();
    expect(sent(call, 'decideWorkflowStep')[0]).toMatchObject({
      ifMatch: 4,
      params: { stepId: step.stepId },
      body: { outcome: 'approved' },
    });
  });

  it('sends_a_repair_back_only_with_a_comment', async () => {
    const user = userEvent.setup();
    const step = { stepId: '0190c7a1-0000-7000-8000-000000000599', rowVersion: 2 };
    const { client, call } = server(snag({ status: 'rectified', openStep: step }));
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Send back' }));
    expect(sent(call, 'decideWorkflowStep')).toHaveLength(0);
    await user.type(screen.getByLabelText('Comment'), 'The joint is still open.');
    await user.click(screen.getByRole('button', { name: 'Send back' }));
    await waitFor(() => {
      expect(sent(call, 'decideWorkflowStep')[0]).toMatchObject({
        body: { outcome: 'revise_and_resubmit', comment: 'The joint is still open.' },
      });
    });
  });
});

describe('the form of a snag in repair', () => {
  const opened = async (status: SnagDetail['status']) => {
    const user = userEvent.setup();
    await renderApp({
      path: ONE,
      apiClient: server(snag({ status, actions: ['edit'] })).client,
    });
    await user.click(await screen.findByRole('button', { name: 'Change' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change the snag' });
    return ['Place', 'Discipline'].map((label) => within(dialog).getByLabelText(label));
  };

  it('keeps_the_place_and_the_trade', async () => {
    for (const select of await opened('assigned')) expect(select).toBeDisabled();
  });

  it('changes_them_while_the_snag_is_open', async () => {
    for (const select of await opened('open')) expect(select).toBeEnabled();
  });
});
