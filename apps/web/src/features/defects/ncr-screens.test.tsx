import {
  ncrChoicesSchema,
  ncrCostSchema,
  ncrDetailSchema,
  ncrSummarySchema,
  type NcrDetail,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../api/client';
import { ApiError } from '../../api/errors';
import { seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-api';
import {
  ncr,
  NCR_CHOICES,
  NCR_COST,
  NCR_MAINS,
  NCR_SUB,
  ncrResponse,
  ncrRow,
  REJECTED,
} from '../../test/fake-ncrs';
import { renderApp } from '../../test/render-app';

const LIST = `/projects/${TEST_PROJECT.projectId}/ncrs`;
const ONE = `${LIST}/${ncr().id}`;
const AMOUNT = /1,250\.50/;
const READS_COST = ['ncr:view', 'ncr:view_cost'];

interface Options {
  readonly canCreate?: boolean;
  /** What the cost route answers: the cost, or a refusal with this status. */
  readonly cost?: 'shown' | number;
  readonly refuse?: ApiError;
}

function server(record: NcrDetail = ncr(), options: Options = {}) {
  const { canCreate = true, cost = 404, refuse } = options;
  const call = vi.fn((route: RouteContract, _options?: unknown) => {
    const answers: Readonly<Record<string, unknown>> = {
      listNcrs: { items: [ncrRow(record)], nextCursor: null },
      getNcrChoices: canCreate ? NCR_CHOICES : { ...NCR_CHOICES, canCreate },
      getNcr: record,
    };
    const answer = answers[route.operationId];
    if (route.operationId === 'getNcrCost') {
      if (cost === 'shown') return Promise.resolve({ status: 200, data: NCR_COST });
      const failure = { code: 'NOT_FOUND', message: 'No.', operation: 'getNcrCost', status: cost };
      return Promise.reject(new ApiError(failure));
    }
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

describe('the fake reports', () => {
  it('are_what_the_contract_says', () => {
    ncrDetailSchema.strict().parse(ncr({ responses: [ncrResponse()] }));
    ncrSummarySchema.strict().parse(ncrRow(ncr()));
    ncrChoicesSchema.strict().parse(NCR_CHOICES);
    ncrCostSchema.strict().parse(NCR_COST);
  });
});

describe('the report register', () => {
  it('shows_each_report_and_asks_by_state_and_severity', async () => {
    const user = userEvent.setup();
    const { client, call } = server();
    await renderApp({ path: LIST, apiClient: client });
    await screen.findByRole('link', { name: 'TWR-NCR-0004' });
    await pick(user, document.body, 'Status', 'Issued');
    await pick(user, document.body, 'Severity', 'Critical');
    await waitFor(() => {
      expect(sent(call, 'listNcrs').at(-1)).toMatchObject({
        query: { status: 'issued', severity: 'critical' },
      });
    });
    expect(await seriousViolations()).toEqual([]);
  });

  it('offers_no_new_report_to_who_may_not_write', async () => {
    await renderApp({ path: LIST, apiClient: server(ncr(), { canCreate: false }).client });
    await screen.findByRole('link', { name: 'TWR-NCR-0004' });
    expect(screen.queryByRole('button', { name: 'New report' })).not.toBeInTheDocument();
  });

  it('writes_a_report_from_a_rejected_inspection_once_it_is_complete', async () => {
    const user = userEvent.setup();
    const { client, call } = server();
    await renderApp({ path: LIST, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'New report' }));
    const dialog = screen.getByRole('dialog');
    await pick(user, dialog, 'Source', 'Rejected inspection');
    await user.type(within(dialog).getByLabelText('Category'), 'Concrete');
    await user.type(within(dialog).getByLabelText('What is wrong'), 'Honeycombing');
    // Everything else is given: only the inspection is still missing.
    await pick(user, dialog, 'Discipline', /Civil|CIVIL/);
    await pick(user, dialog, 'Place', /Level 5/);
    await pick(user, dialog, 'Responsible company', 'Gulf Build');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(sent(call, 'createNcr')).toHaveLength(0);
    await pick(user, dialog, 'Inspection', REJECTED.ref);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent(call, 'createNcr')[0]).toMatchObject({
        body: {
          sourceKind: 'wir',
          sourceRequestId: REJECTED.id,
          disciplineCode: 'CIVIL',
          locationNodeId: REJECTED.locationNodeId,
          wbsNodeId: REJECTED.wbsNodeId,
          responsibleOrgId: REJECTED.ownerOrgId,
          causesDelay: false,
        },
      });
    });
  });

  it('names_the_main_contractor_and_the_delayed_work_when_they_are_needed', async () => {
    const user = userEvent.setup();
    const { client, call } = server();
    await renderApp({ path: LIST, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'New report' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Category'), 'Concrete');
    await user.type(within(dialog).getByLabelText('What is wrong'), 'Honeycombing');
    await pick(user, dialog, 'Discipline', /Civil|CIVIL/);
    await pick(user, dialog, 'Place', /Level 5/);
    await pick(user, dialog, 'Responsible company', NCR_SUB.nameEn);
    await pick(user, dialog, 'Main contractor who answers', 'Coast Build');
    await pick(user, dialog, 'Does it delay other work?', 'Yes');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(sent(call, 'createNcr')).toHaveLength(0);
    await pick(user, dialog, 'Delayed work package', /Concrete works/);
    await pick(user, dialog, 'Delayed place', /Level 5/);
    await user.type(within(dialog).getByLabelText('Days of delay (estimate)'), '3');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent(call, 'createNcr')[0]).toMatchObject({
        body: {
          respondingOrgId: NCR_MAINS[1]?.id,
          causesDelay: true,
          delayDaysEstimate: 3,
        },
      });
    });
  });

  it('is_read_in_arabic', async () => {
    await renderApp({ path: LIST, language: 'ar', apiClient: server().client });
    expect(await screen.findByText('الخليج للبناء')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('تقارير عدم المطابقة');
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('one report', () => {
  it('offers_only_what_the_server_says_the_reader_may_do', async () => {
    await renderApp({ path: ONE, apiClient: server().client });
    await screen.findByText('Honeycombing on the column face.');
    await screen.findByRole('heading', { name: 'History' });
    for (const name of ['Edit', 'Issue', 'Withdraw', 'Acknowledge', 'Close report']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(await seriousViolations()).toEqual([]);
  });

  it('acknowledges_at_the_version_read_and_says_why_it_is_refused', async () => {
    const user = userEvent.setup();
    const refuse = new ApiError({
      code: 'NCR_NOT_OPEN',
      message: 'Closed.',
      operation: 'acknowledgeNcr',
      status: 422,
    });
    const { client, call } = server(ncr({ actions: ['acknowledge'] }), { refuse });
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Acknowledge' }));
    expect(await screen.findByText('The report is closed or withdrawn.')).toBeInTheDocument();
    expect(sent(call, 'acknowledgeNcr')[0]).toMatchObject({ ifMatch: 2 });
  });

  it('sends_a_root_cause_only_once_all_of_it_is_written', async () => {
    const user = userEvent.setup();
    const record = ncr({ status: 'acknowledged', actions: ['respond'] });
    const { client, call } = server(record);
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Propose action' }));
    const dialog = screen.getByRole('dialog');
    await pick(user, dialog, 'Root cause', 'Workmanship');
    await user.type(within(dialog).getByLabelText('What happened and why'), 'Rushed.');
    await pick(user, dialog, 'What to do with the work', 'Repair');
    await user.type(within(dialog).getByLabelText('Corrective action'), 'Make good.');
    await user.type(within(dialog).getByLabelText('Preventive action'), 'Brief the gang.');
    await user.type(within(dialog).getByLabelText('Done by'), '2027-01-31');
    await user.click(within(dialog).getByRole('button', { name: 'Send for acceptance' }));
    expect(within(dialog).getByText('Write at least 10 characters.')).toBeInTheDocument();
    expect(sent(call, 'respondNcr')).toHaveLength(0);
    await user.type(within(dialog).getByLabelText('What happened and why'), ' Not vibrated.');
    await user.click(within(dialog).getByRole('button', { name: 'Send for acceptance' }));
    await waitFor(() => {
      expect(sent(call, 'respondNcr')[0]).toMatchObject({
        ifMatch: 2,
        body: { rootCauseCategory: 'workmanship', actionDueOn: '2027-01-31' },
      });
    });
  });

  it('accepts_the_action_or_sends_it_back_with_the_reason', async () => {
    const user = userEvent.setup();
    const step = { stepId: '0190c7a1-0000-7000-8000-000000000699', rowVersion: 5 };
    const record = ncr({ status: 'rca_proposed', responses: [ncrResponse()], openStep: step });
    const { client, call } = server(record);
    await renderApp({ path: ONE, apiClient: client });
    expect(await screen.findByText('Break out and make good.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Comment'), 'Name the mortar.');
    await user.click(screen.getByRole('button', { name: 'Send back' }));
    await waitFor(() => {
      expect(sent(call, 'decideWorkflowStep')[0]).toMatchObject({
        ifMatch: 5,
        body: { outcome: 'revise_and_resubmit', comment: 'Name the mortar.' },
      });
    });
  });

  it('links_one_of_the_inspections_that_check_the_repair', async () => {
    const user = userEvent.setup();
    const option = { id: REJECTED.id, ref: 'TWR-WIR-0009' };
    const record = ncr({
      status: 'rectified',
      actions: ['reinspection'],
      reinspectionOptions: [option],
    });
    const { client, call } = server(record);
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Link re-inspection' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Link' }));
    expect(sent(call, 'linkNcrReinspection')).toHaveLength(0);
    await pick(user, dialog, 'Re-inspection', option.ref);
    await user.click(within(dialog).getByRole('button', { name: 'Link' }));
    await waitFor(() => {
      expect(sent(call, 'linkNcrReinspection')[0]).toMatchObject({
        body: { inspectionRequestId: option.id },
      });
    });
  });
});

describe('the cost of a report', () => {
  const decided = ncr({ costState: 'decided', hasCost: true });

  it('shows_the_amount_to_whoever_the_cost_route_answers', async () => {
    await renderApp({
      path: ONE,
      apiClient: server(decided, { cost: 'shown' }).client,
      permissions: READS_COST,
    });
    expect(await screen.findByText(AMOUNT)).toBeInTheDocument();
    expect(screen.getByText('Rework of two columns.')).toBeInTheDocument();
  });

  it('shows_no_amount_and_no_failure_to_a_company_outside_the_contract', async () => {
    const { client, call } = server(decided, { cost: 404 });
    await renderApp({ path: ONE, apiClient: client, permissions: READS_COST });
    await screen.findByText('The cost has been decided.');
    await waitFor(() => {
      expect(sent(call, 'getNcrCost')).not.toHaveLength(0);
    });
    expect(screen.queryByText(AMOUNT)).not.toBeInTheDocument();
    expect(screen.queryByText('The cost could not be loaded')).not.toBeInTheDocument();
  });

  it('says_so_when_the_cost_fails_to_load', async () => {
    await renderApp({
      path: ONE,
      apiClient: server(decided, { cost: 500 }).client,
      permissions: READS_COST,
    });
    expect(
      await screen.findByText('The cost could not be loaded', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
  });

  it('asks_no_amount_for_a_reader_without_the_right_to_amounts', async () => {
    const { client, call } = server(decided, { cost: 'shown' });
    await renderApp({ path: ONE, apiClient: client, permissions: ['ncr:view'] });
    await screen.findByText('The cost has been decided.');
    await screen.findByRole('heading', { name: 'History' });
    expect(sent(call, 'getNcrCost')).toHaveLength(0);
    expect(screen.queryByText(AMOUNT)).not.toBeInTheDocument();
  });

  it('asks_no_amount_where_there_is_none', async () => {
    const { client, call } = server(ncr({ costState: 'pending_decision' }));
    await renderApp({ path: ONE, apiClient: client, permissions: READS_COST });
    await screen.findByText('A decision on the cost is awaited.');
    expect(sent(call, 'getNcrCost')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Decide the cost' })).not.toBeInTheDocument();
  });

  it('records_an_estimate_in_fils_and_refuses_what_is_not_an_amount', async () => {
    const user = userEvent.setup();
    const record = ncr({ costState: 'pending_decision', actions: ['decideCost'] });
    const { client, call } = server(record);
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Decide the cost' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Reason'), 'Rework of two columns.');
    await user.type(within(dialog).getByLabelText('Amount (AED)'), '12,5');
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    expect(within(dialog).getByText(/Enter an amount/)).toBeInTheDocument();
    expect(sent(call, 'decideNcrCost')).toHaveLength(0);
    await user.clear(within(dialog).getByLabelText('Amount (AED)'));
    await user.type(within(dialog).getByLabelText('Amount (AED)'), '1,250.50');
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    await waitFor(() => {
      expect(sent(call, 'decideNcrCost')[0]).toMatchObject({
        ifMatch: 2,
        body: { decision: 'estimated', estimatedCostMinor: 125_050, currency: 'AED' },
      });
    });
  });

  it('records_only_why_nothing_is_charged_without_a_contract', async () => {
    const user = userEvent.setup();
    const record = ncr({ costState: 'pending_decision', actions: ['decideWithoutContract'] });
    const { client, call } = server(record);
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Decide the cost' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByLabelText('Amount (AED)')).not.toBeInTheDocument();
    await pick(user, dialog, 'Why nothing is charged', 'Accepted as it is');
    await user.type(within(dialog).getByLabelText('Reason'), 'No effect.');
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    await waitFor(() => {
      expect(sent(call, 'decideNcrWithoutContract')[0]).toMatchObject({
        body: { basis: 'accepted_as_is', reason: 'No effect.' },
      });
    });
  });
});
