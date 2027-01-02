import {
  createEotClaimRoute,
  decideWorkflowStepRoute,
  determineEotClaimRoute,
  editEotClaimRoute,
  submitEotClaimRoute,
  type EotClaimDetail,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import { claim, fakeEot } from '../../test/fake-eot';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/eot-claims`;
const RECORD = `${REGISTER}/${claim().id}`;
const CONTRACTOR = ['eot_claim:view', 'eot_claim:create', 'eot_claim:edit', 'eot_claim:submit'];
const STEP = { stepId: '0190c7a1-0000-7000-8000-00000000c0de', rowVersion: 1 };
const ASSESSING = claim({ status: 'under_assessment', openStep: STEP });

async function open(
  path: string,
  records?: readonly EotClaimDetail[],
  permissions: readonly string[] = CONTRACTOR,
) {
  const eot = fakeEot(records);
  await renderApp({ path, permissions, apiClient: eot.client });
  return (route: RouteContract) =>
    eot.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the register of claims for time', () => {
  it('lists_each_claim_with_its_days', async () => {
    await open(REGISTER);

    const row = await screen.findByRole('row', { name: /EOT-0001/ });
    expect(row).toHaveTextContent('Late access to the basement');
    expect(row).toHaveTextContent('Owner');
    expect(row).toHaveTextContent('21');
  });

  it('offers_a_new_claim_only_to_who_may_draft_one', async () => {
    await open(REGISTER, undefined, ['eot_claim:view']);

    await screen.findByRole('row', { name: /EOT-0001/ });
    expect(screen.queryByRole('button', { name: 'New claim' })).not.toBeInTheDocument();
  });

  it('drafts_a_claim_and_asks_which_neutral_event', async () => {
    const sent = await open(REGISTER);
    await userEvent.click(await screen.findByRole('button', { name: 'New claim' }));
    const dialog = screen.getByRole('dialog', { name: 'New claim' });
    await within(dialog).findByRole('option', { name: 'MC-001' });
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Contract/), 'MC-001');
    await userEvent.type(within(dialog).getByLabelText(/^Title in English/), 'Dust storms');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Cause/), 'Neither side');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(sent(createEotClaimRoute)).toEqual([]);

    await userEvent.selectOptions(within(dialog).getByLabelText(/^Which event/), 'Weather');
    await userEvent.type(within(dialog).getByLabelText(/^Days claimed/), '4');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(createEotClaimRoute)).toHaveLength(1);
    });
    expect(sent(createEotClaimRoute)[0]?.body).toMatchObject({
      causeParty: 'neutral',
      neutralCause: 'weather',
      daysClaimed: 4,
    });
  });
});

describe('one claim for time', () => {
  it('records_a_notice_only_when_it_is_complete', async () => {
    const sent = await open(RECORD, [claim({ actions: ['edit'] })]);
    await userEvent.click(await screen.findByRole('button', { name: 'Change' }));
    const dialog = screen.getByRole('dialog', { name: 'Change' });
    await userEvent.type(within(dialog).getByLabelText(/^Notice served on/), '2026-12-01');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(sent(editEotClaimRoute)).toEqual([]);

    await userEvent.selectOptions(within(dialog).getByLabelText(/^Served to/), 'The engineer');
    await userEvent.type(within(dialog).getByLabelText(/^Notice clause/), '20.2.1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(editEotClaimRoute)).toHaveLength(1);
    });
    expect(sent(editEotClaimRoute)[0]).toMatchObject({
      body: {
        noticeServedOn: '2026-12-01',
        noticeServedTo: 'engineer',
        noticeClauseRef: '20.2.1',
      },
      ifMatch: 3,
    });
  });

  it('submits_the_version_the_person_was_asked_about', async () => {
    const sent = await open(RECORD, [claim({ actions: ['submit'] })]);
    await userEvent.click(await screen.findByRole('button', { name: 'Submit' }));
    const dialog = screen.getByRole('dialog', { name: 'Submit' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));

    await waitFor(() => {
      expect(sent(submitEotClaimRoute)).toHaveLength(1);
    });
    expect(sent(submitEotClaimRoute)[0]?.ifMatch).toBe(3);
  });

  it('lets_the_consultant_approve_only_after_recording_the_days', async () => {
    const sent = await open(RECORD, [ASSESSING], ['eot_claim:view']);
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(sent(decideWorkflowStepRoute)).toEqual([]);
    expect(screen.getByText(/Record the days you determine/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/^Days determined/), '14');
    await userEvent.click(screen.getByRole('button', { name: 'Record days' }));
    await waitFor(() => {
      expect(sent(determineEotClaimRoute)).toHaveLength(1);
    });
    expect(sent(determineEotClaimRoute)[0]?.body).toEqual({ daysDetermined: 14 });

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Days' })).toHaveTextContent('14');
    });
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => {
      expect(sent(decideWorkflowStepRoute)).toHaveLength(1);
    });
  });

  it('asks_why_before_sending_back', async () => {
    const sent = await open(RECORD, [ASSESSING], ['eot_claim:view']);
    await userEvent.click(await screen.findByRole('button', { name: 'Send back' }));
    expect(sent(decideWorkflowStepRoute)).toEqual([]);

    await userEvent.type(screen.getByLabelText(/^Comment/), 'Attach the programme.');
    await userEvent.click(screen.getByRole('button', { name: 'Send back' }));
    await waitFor(() => {
      expect(sent(decideWorkflowStepRoute)).toHaveLength(1);
    });
    expect(sent(decideWorkflowStepRoute)[0]?.body).toEqual({
      outcome: 'revise_and_resubmit',
      comment: 'Attach the programme.',
    });
  });

  it('offers_the_owner_no_decision_until_a_claim_can_be_signed', async () => {
    await open(RECORD, [claim({ status: 'awaiting_owner', openStep: STEP })]);

    expect(await screen.findByText(/cannot be signed yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });
});
