import {
  createSignatureChallengeRoute,
  createDeviationRoute,
  decideWorkflowStepRoute,
  putDeviationCostRoute,
  startDeviationAssessmentRoute,
  withdrawDeviationRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import { challenge } from '../../test/fake-submittals';
import { deviation, fakeDeviations, type FakeDeviations } from '../../test/fake-deviations';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/deviations`;
const RECORD = `${REGISTER}/${deviation().id}`;
const CONTRACTOR = ['deviation:view', 'deviation:create', 'deviation:edit'];
const STEP = { stepId: '0190c7a1-0000-7000-8000-00000000c0de', rowVersion: 1 };

async function open(path: string, server: FakeDeviations = {}, permissions = CONTRACTOR) {
  const deviations = fakeDeviations(server);
  const app = await renderApp({ path, permissions, apiClient: deviations.client });
  const sent = (route: RouteContract) =>
    deviations.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the deviation register', () => {
  it('lists_each_deviation_with_its_status_and_no_amount', async () => {
    await open(REGISTER);

    const row = await screen.findByRole('row', { name: /DEV-0001/ });
    expect(row).toHaveTextContent('Another door maker');
    expect(row).toHaveTextContent('Recorded');
    expect(row).toHaveTextContent('Major');
    expect(document.body).not.toHaveTextContent(/AED|45,000/);
  });

  it('offers_a_new_deviation_only_to_who_may_record_one', async () => {
    await open(REGISTER, {}, ['deviation:view']);

    await screen.findByRole('row', { name: /DEV-0001/ });
    expect(screen.queryByRole('button', { name: 'New deviation' })).not.toBeInTheDocument();
  });

  it('records_a_finding_under_a_main_contract', async () => {
    const { sent } = await open(REGISTER);
    await userEvent.click(await screen.findByRole('button', { name: 'New deviation' }));
    const dialog = screen.getByRole('dialog', { name: 'New deviation' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(sent(createDeviationRoute)).toEqual([]);

    await within(dialog).findByRole('option', { name: 'MC-001' });
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Contract/), 'MC-001');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Found by/), 'Technical query');
    await userEvent.type(within(dialog).getByLabelText(/^Title in English/), 'Thinner slab');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Category/), 'Method');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Severity/), 'Minor');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(createDeviationRoute)).toHaveLength(1);
    });
    expect(sent(createDeviationRoute)[0]?.body).toMatchObject({
      sourceKind: 'technical_query',
      titleEn: 'Thinner slab',
      category: 'method',
      severity: 'minor',
      specSectionRef: null,
    });
  });
});

describe('one deviation', () => {
  it('shows_a_saving_to_a_contracting_party', async () => {
    await open(RECORD);

    const cost = await screen.findByRole('region', { name: 'Cost effect' });
    expect(cost).toHaveTextContent(/-.*45,000\.00/);
  });

  it('tells_a_consultant_only_that_there_is_a_cost_effect', async () => {
    await open(RECORD, { cost: 403 }, ['deviation:view']);

    const cost = await screen.findByRole('region', { name: 'Cost effect' });
    expect(cost).toHaveTextContent('Only the two contracting parties see it.');
    expect(document.body).not.toHaveTextContent(/AED|45,000/);
  });

  it('records_a_cost_in_signed_minor_units', async () => {
    const { sent } = await open(RECORD, { cost: 404 });
    await userEvent.click(await screen.findByRole('button', { name: 'Record the cost effect' }));
    const dialog = screen.getByRole('dialog', { name: 'Record the cost effect' });
    await userEvent.type(within(dialog).getByLabelText(/^Change in cost/), '-1,250.5');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(putDeviationCostRoute)).toHaveLength(1);
    });
    expect(sent(putDeviationCostRoute)[0]?.body).toMatchObject({
      currency: 'AED',
      costImpactMinor: -125_050,
      contractorShareMinor: null,
    });
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Cost effect' })).toHaveTextContent(/45,000/);
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('takes_no_cost_once_it_is_decided', async () => {
    await open(RECORD, { records: [deviation({ status: 'accepted' })] });

    await screen.findByRole('region', { name: 'Cost effect' });
    expect(screen.queryByRole('button', { name: /cost effect/ })).not.toBeInTheDocument();
  });

  it('starts_the_assessment_with_the_severity_the_consultant_states', async () => {
    const { sent } = await open(RECORD, {
      records: [deviation({ actions: ['start_assessment'] })],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Start assessment' }));
    const dialog = screen.getByRole('dialog', { name: 'Start assessment' });
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Severity/), 'Critical');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start assessment' }));

    await waitFor(() => {
      expect(sent(startDeviationAssessmentRoute)).toHaveLength(1);
    });
    expect(sent(startDeviationAssessmentRoute)[0]).toMatchObject({
      body: { severity: 'critical', affectsAuthorityApproval: false },
      ifMatch: 2,
    });
  });

  it('asks_why_before_withdrawing', async () => {
    const { sent } = await open(RECORD, { records: [deviation({ actions: ['withdraw'] })] });
    await userEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    const dialog = screen.getByRole('dialog', { name: 'Withdraw' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Withdraw' }));
    expect(sent(withdrawDeviationRoute)).toEqual([]);

    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Recorded twice.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => {
      expect(sent(withdrawDeviationRoute)).toHaveLength(1);
    });
    expect(sent(withdrawDeviationRoute)[0]?.body).toEqual({ reason: 'Recorded twice.' });
  });

  it('asks_why_before_rejecting', async () => {
    const { sent } = await open(RECORD, {
      records: [deviation({ status: 'under_assessment', openStep: STEP })],
      cost: 403,
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    expect(sent(decideWorkflowStepRoute)).toEqual([]);

    await userEvent.type(screen.getByLabelText(/^Comment/), 'Use the named maker.');
    await userEvent.click(screen.getByRole('button', { name: 'Reject' }));
    await waitFor(() => {
      expect(sent(decideWorkflowStepRoute)).toHaveLength(1);
    });
    expect(sent(decideWorkflowStepRoute)[0]?.body).toEqual({
      outcome: 'rejected',
      comment: 'Use the named maker.',
    });
  });

  it('has_the_owner_sign_an_acceptance_instead_of_recording_it', async () => {
    const waiting = deviation({ status: 'awaiting_owner', openStep: STEP });
    const { sent } = await open(RECORD, { records: [waiting], signing: challenge() });

    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));

    await screen.findByRole('dialog', { name: 'Sign your decision' });
    expect(sent(createSignatureChallengeRoute)[0]?.body).toMatchObject({
      recordType: 'deviation',
      recordId: waiting.id,
      intentCode: 'approve_record',
      outcome: 'approved',
    });
    expect(sent(decideWorkflowStepRoute)).toEqual([]);
  });
});
