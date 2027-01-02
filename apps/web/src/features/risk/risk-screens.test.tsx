import {
  closeRiskRoute,
  createRiskRoute,
  getRiskCostRoute,
  getRiskRoute,
  listRisksRoute,
  putRiskCostRoute,
  shareRiskRoute,
  type RiskCost,
  type RiskDetail,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient, CallOptions } from '../../api/client';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/risks`;
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000000${tail}`;
const BUILDER = {
  organisationId: id('b1'),
  organisationName: 'Ironbark',
  organisationNameAr: 'أيرنبارك',
};
const CLIENT = { organisationId: id('b2'), organisationName: 'Cedar', organisationNameAr: 'سيدار' };

const OWN: RiskDetail = {
  id: id('01'),
  riskNo: 1,
  owner: BUILDER,
  own: true,
  title: 'Late steel',
  category: 'procurement',
  probability: 4,
  impact: 4,
  score: 16,
  status: 'open',
  reviewOn: null,
  closedOn: null,
  rowVersion: 3,
  description: 'Mill slot not confirmed.',
  mitigation: null,
  closeNote: null,
  sharedWith: [],
  canEdit: true,
  canClose: true,
};
const SHOWN: RiskDetail = {
  ...OWN,
  id: id('02'),
  owner: CLIENT,
  own: false,
  title: 'Permit delay',
  canEdit: false,
  canClose: false,
};
const COST: RiskCost = {
  currency: 'AED',
  costImpactMinor: 25_000_000,
  contingencyMinor: 1_000_000,
  rowVersion: 2,
};

interface Server {
  readonly risks?: readonly RiskDetail[];
  readonly cost?: RiskCost;
  readonly refuseChanges?: Error;
}

async function open(path: string, server: Server = {}, language: 'en' | 'ar' = 'en') {
  const risks = server.risks ?? [OWN, SHOWN];
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const { operationId } = route;
    const ok = (data: unknown, status = 200) => Promise.resolve({ status, data });
    const record = risks.find((one) => one.id === options.params?.['riskId']);
    const notFound = () => Promise.reject(refusal(404, 'NOT_FOUND', operationId));
    switch (operationId) {
      case listRisksRoute.operationId:
        return ok({
          items: risks,
          truncated: false,
          canCreate: true,
          shareableCompanies: [CLIENT],
        });
      case getRiskRoute.operationId:
        return record ? ok(record) : notFound();
      case getRiskCostRoute.operationId:
        return server.cost ? ok(server.cost) : notFound();
      default:
        if (server.refuseChanges) return Promise.reject(server.refuseChanges);
        return ok(operationId === createRiskRoute.operationId ? OWN : {}, 201);
    }
  });
  const app = await renderApp({
    path,
    language,
    permissions: ['risk:view'],
    projects: [TEST_PROJECT],
    apiClient: { call } as unknown as ApiClient,
  });
  const sent = (route: RouteContract) =>
    call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const card = async (name: string) => within(await screen.findByRole('region', { name }));

describe('the risk register', () => {
  it('says_whose_each_risk_is_and_how_it_rates', async () => {
    await open(REGISTER);

    const rows = within(await screen.findByRole('table', { name: 'Risk register' }));
    await rows.findByText('Late steel');
    const [, mine, theirs] = rows.getAllByRole('row');
    expect(mine).toHaveTextContent('High, 16');
    expect(mine).toHaveTextContent('Your company · 1');
    expect(theirs).toHaveTextContent('Cedar');
    expect(await seriousViolations()).toEqual([]);
  });

  it('records_a_risk_only_once_what_is_needed_is_filled', async () => {
    const app = await open(REGISTER);
    await userEvent.click(await screen.findByRole('button', { name: 'New risk' }));
    const dialog = within(screen.getByRole('dialog'));

    await userEvent.click(dialog.getByRole('button', { name: 'Record risk' }));
    expect(dialog.getAllByText('This is needed.')).toHaveLength(4);
    expect(app.sent(createRiskRoute)).toHaveLength(0);

    await userEvent.type(dialog.getByRole('textbox', { name: /Risk/ }), 'Late steel');
    await userEvent.selectOptions(dialog.getByRole('combobox', { name: /Category/ }), 'design');
    await userEvent.selectOptions(dialog.getByRole('combobox', { name: /Probability/ }), '4');
    await userEvent.selectOptions(dialog.getByRole('combobox', { name: /Impact/ }), '3');
    await userEvent.click(dialog.getByRole('button', { name: 'Record risk' }));

    await waitFor(() => {
      expect(app.sent(createRiskRoute)).toHaveLength(1);
    });
    expect(app.sent(createRiskRoute)[0]?.body).toEqual({
      title: 'Late steel',
      category: 'design',
      probability: 4,
      impact: 3,
    });
  });

  it('reads_in_arabic_with_the_arabic_names', async () => {
    await open(REGISTER, {}, 'ar');

    const rows = within(await screen.findByRole('table', { name: 'سجل المخاطر' }));
    expect(await rows.findByText('سيدار')).toBeInTheDocument();
    expect(rows.getByText('شركتك · 1')).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('one risk', () => {
  it('shows_its_owner_the_cost_and_who_else_sees_it', async () => {
    const app = await open(`${REGISTER}/${OWN.id}`, { cost: COST });
    await heading('Late steel');

    expect(await (await card('Cost')).findByText(/250,000\.00/)).toBeInTheDocument();
    const shares = await card('Who else sees it');
    await userEvent.click(shares.getByRole('button', { name: 'Choose companies' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Cedar' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(app.sent(shareRiskRoute)).toHaveLength(1);
    });
    expect(app.sent(shareRiskRoute)[0]?.body).toEqual({
      organisationIds: [CLIENT.organisationId],
    });
    expect(await seriousViolations()).toEqual([]);
  });

  it('gives_another_company_no_cost_no_shares_and_no_buttons', async () => {
    const app = await open(`${REGISTER}/${SHOWN.id}`, { cost: COST });
    await heading('Permit delay');

    expect(screen.queryByRole('region', { name: 'Cost' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Who else sees it' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close risk' })).not.toBeInTheDocument();
    expect(app.sent(getRiskCostRoute)).toHaveLength(0);
  });

  it('records_the_cost_as_whole_fils_against_the_version_seen', async () => {
    const app = await open(`${REGISTER}/${OWN.id}`, { cost: COST });
    const cost = await card('Cost');
    await userEvent.click(await cost.findByRole('button', { name: 'Change the cost' }));
    const dialog = within(screen.getByRole('dialog'));
    const impact = dialog.getByRole('textbox', { name: /Cost impact/ });

    await userEvent.clear(impact);
    await userEvent.type(impact, '12,5');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(app.sent(putRiskCostRoute)).toHaveLength(0);

    await userEvent.clear(impact);
    await userEvent.type(impact, '1,250.50');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(app.sent(putRiskCostRoute)).toHaveLength(1);
    });
    expect(app.sent(putRiskCostRoute)[0]).toMatchObject({
      ifMatch: 2,
      body: { currency: 'AED', costImpactMinor: 125_050, contingencyMinor: 1_000_000 },
    });
  });

  it('is_closed_with_a_reason_and_keeps_the_dialog_when_the_server_says_no', async () => {
    const app = await open(`${REGISTER}/${OWN.id}`, {
      refuseChanges: refusal(409, 'STALE_VERSION', 'closeRisk'),
    });
    await heading('Late steel');
    await userEvent.click(screen.getByRole('button', { name: 'Close risk' }));
    const dialog = within(screen.getByRole('dialog'));

    await userEvent.type(dialog.getByRole('textbox', { name: /Why/ }), 'Steel arrived');
    await userEvent.click(dialog.getByRole('button', { name: 'Close risk' }));

    expect(await dialog.findByText('The change was not made')).toBeInTheDocument();
    expect(app.sent(closeRiskRoute)[0]).toMatchObject({
      ifMatch: 3,
      body: { note: 'Steel arrived' },
    });
  });

  it('is_not_found_when_the_server_does_not_give_it', async () => {
    await open(`${REGISTER}/${id('09')}`);

    expect(await screen.findByRole('heading', { name: /not found/i })).toBeInTheDocument();
  });
});
