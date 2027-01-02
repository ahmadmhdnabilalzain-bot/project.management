import {
  createPaymentClaimRoute,
  getPaymentClaimAmountRoute,
  getPaymentClaimRoute,
  listContractsRoute,
  listPaymentClaimsRoute,
  putPaymentClaimAmountRoute,
  takePaymentClaimStepRoute,
  type PaymentClaim,
  type PaymentClaimDetail,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CallOptions } from '../../api/client';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/payment-claims`;
const CLAIM_ID = '0190c7a1-0000-7000-8000-00000000c011';
const CONTRACT_ID = '0190c7a1-0000-7000-8000-00000000c001';

const company = (suffix: string, name: string, nameAr: string) => ({
  organisationId: `0190c7a1-0000-7000-8000-0000000000${suffix}`,
  organisationName: name,
  organisationNameAr: nameAr,
});
const BUILDER = company('b1', 'Ironbark Contracting', 'أيرنبارك للمقاولات');
const OWNER = company('e1', 'Cedar Developments', 'سيدار للتطوير');

const LATE: PaymentClaim = {
  id: CLAIM_ID,
  contractId: CONTRACT_ID,
  contractReference: 'CTR-001',
  claimNo: 11,
  contractor: BUILDER,
  periodFrom: '2026-10-01',
  periodTo: '2026-10-31',
  stage: 'certified',
  holder: { ...OWNER, role: 'employer' },
  dueOn: '2026-12-23',
  daysLate: 9,
  paidOn: null,
  rowVersion: 4,
};

const detail = (changes: Partial<PaymentClaimDetail> = {}): PaymentClaimDetail => ({
  ...LATE,
  steps: [
    {
      ...OWNER,
      seq: 1,
      kind: 'certify',
      stageFrom: 'under_review',
      stageTo: 'certified',
      userName: null,
      note: null,
      dueOn: null,
      correctsSeq: null,
      at: '2026-11-20T08:00:00.000Z',
    },
  ],
  actions: [],
  ...changes,
});

interface Server {
  readonly claim?: PaymentClaimDetail;
  /** The claim route refuses the caller. */
  readonly isClaimRefused?: boolean;
  /** What the amount route says; left out, it refuses. */
  readonly amountMinor?: number | 'not-entered';
}

function fakeClaims({ claim = detail(), isClaimRefused = false, amountMinor }: Server) {
  let hasSaved = false;
  return vi.fn((route: RouteContract, _options: CallOptions = {}): Promise<unknown> => {
    const ok = (data: unknown, status = 200) => Promise.resolve({ status, data });
    const no = (status: number, code: string) =>
      Promise.reject(refusal(status, code, route.operationId));
    switch (route.operationId) {
      case listPaymentClaimsRoute.operationId:
        return ok({ items: [LATE], truncated: false });
      case getPaymentClaimRoute.operationId:
        return isClaimRefused ? no(403, 'FORBIDDEN') : ok(claim);
      case takePaymentClaimStepRoute.operationId:
        return ok(claim);
      case createPaymentClaimRoute.operationId:
        return ok(claim, 201);
      case listContractsRoute.operationId:
        return ok({ items: [{ id: CONTRACT_ID, reference: 'CTR-001' }], nextCursor: null });
      case getPaymentClaimAmountRoute.operationId:
        if (amountMinor === undefined) return no(403, 'FORBIDDEN');
        if (amountMinor === 'not-entered') {
          // A real server takes a moment: the card must stand while it is asked again.
          return new Promise((resolve) => setTimeout(resolve, 20)).then(() =>
            hasSaved
              ? ok({ currency: 'AED', amountMinor: 12050, rowVersion: 1 })
              : no(404, 'NOT_FOUND'),
          );
        }
        return ok({ currency: 'AED', amountMinor, rowVersion: 2 });
      case putPaymentClaimAmountRoute.operationId:
        hasSaved = true;
        return ok(undefined, 204);
      default:
        return no(404, 'NOT_FOUND');
    }
  });
}

/** Each party, with what its people may do (design section 2). */
const AS = {
  client: { partyType: 'developer', permissions: ['ipc:view', 'ipc:approve'] },
  consultant: { partyType: 'supervision_consultant', permissions: ['ipc:view', 'ipc:certify'] },
  contractor: {
    partyType: 'main_contractor',
    permissions: ['ipc:view', 'ipc:create', 'ipc:submit', 'ipc:edit', 'ipc:view_amount'],
  },
} as const;

async function open(
  path: string,
  who: keyof typeof AS,
  server: Server = {},
  language: 'en' | 'ar' = 'en',
) {
  const call = fakeClaims(server);
  const { partyType, permissions } = AS[who];
  const app = await renderApp({
    path,
    language,
    permissions,
    projects: [{ ...TEST_PROJECT, partyType }],
    apiClient: {
      call: call as never,
      file: () => Promise.reject(new Error('A claim has no file.')),
    },
  });
  const sent = (route: RouteContract) =>
    call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

const CLAIM = `${REGISTER}/${CLAIM_ID}`;
const heading = () => screen.findByRole('heading', { level: 1, name: /CTR-001 · claim 11/ });

describe('the payment claim register', () => {
  it('tells_the_stage_the_delay_and_who_holds_each_claim', async () => {
    const { sent } = await open(REGISTER, 'client');

    const table = within(await screen.findByRole('table', { name: 'Payment claims' }));
    const row = (await table.findByRole('link', { name: 'CTR-001 · claim 11' })).closest('tr');
    expect(row).toHaveTextContent('Certified');
    expect(row).toHaveTextContent('Cedar Developments');
    expect(row).toHaveTextContent('9 days late');
    expect(screen.getByText('1 claim is past its due date')).toBeInTheDocument();
    expect(sent(getPaymentClaimAmountRoute)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'New claim' })).not.toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('reads_in_arabic_with_the_companies_arabic_names', async () => {
    await open(REGISTER, 'consultant', {}, 'ar');

    expect(await screen.findByText('سيدار للتطوير')).toBeInTheDocument();
    expect(screen.getByText('متأخرة 9 أيام')).toBeInTheDocument();
  });

  it('lets_the_contractor_record_a_claim_and_checks_the_period_first', async () => {
    const { sent, router } = await open(REGISTER, 'contractor');

    await userEvent.click(await screen.findByRole('button', { name: 'New claim' }));
    const form = within(await screen.findByRole('dialog', { name: 'New claim' }));
    await form.findByRole('option', { name: 'CTR-001' });
    await userEvent.type(form.getByLabelText('Period from'), '2026-11-30');
    await userEvent.type(form.getByLabelText('Period to'), '2026-11-01');
    await userEvent.click(form.getByRole('button', { name: 'Create claim' }));
    expect(form.getByText('The period ends before it starts.')).toBeInTheDocument();
    expect(sent(createPaymentClaimRoute)).toHaveLength(0);

    await userEvent.clear(form.getByLabelText('Period from'));
    await userEvent.type(form.getByLabelText('Period from'), '2026-11-01');
    await userEvent.clear(form.getByLabelText('Period to'));
    await userEvent.type(form.getByLabelText('Period to'), '2026-11-30');
    await userEvent.click(form.getByRole('button', { name: 'Create claim' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(CLAIM);
    });
    expect(sent(createPaymentClaimRoute)[0]?.body).toEqual({
      contractId: CONTRACT_ID,
      periodFrom: '2026-11-01',
      periodTo: '2026-11-30',
    });
  });
});

describe('one payment claim', () => {
  it.each(['client', 'consultant'] as const)('never_asks_for_the_amount_as_the_%s', async (who) => {
    const { sent } = await open(CLAIM, who, { amountMinor: 123_456_700 });

    await heading();
    await screen.findByText('History');
    expect(sent(getPaymentClaimAmountRoute)).toHaveLength(0);
    expect(screen.queryByText(/1,234,567/)).not.toBeInTheDocument();
  });

  it('offers_only_what_the_server_says_and_takes_the_step_on_the_version_seen', async () => {
    const { sent } = await open(CLAIM, 'client', {
      claim: detail({ actions: ['approve', 'query'] }),
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(screen.queryByRole('button', { name: 'Certify' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change the due date' })).not.toBeInTheDocument();
    const form = within(await screen.findByRole('dialog', { name: 'Approve' }));
    await userEvent.click(form.getByRole('button', { name: 'Approve' }));

    await waitFor(() => {
      expect(sent(takePaymentClaimStepRoute)).toHaveLength(1);
    });
    expect(sent(takePaymentClaimStepRoute)[0]).toMatchObject({
      body: { action: 'approve' },
      ifMatch: 4,
    });
  });

  it('asks_for_the_reason_of_a_query_before_sending_it', async () => {
    const { sent } = await open(CLAIM, 'client', { claim: detail({ actions: ['query'] }) });

    await userEvent.click(await screen.findByRole('button', { name: 'Raise a query' }));
    const form = within(await screen.findByRole('dialog', { name: 'Raise a query' }));
    await userEvent.click(form.getByRole('button', { name: 'Raise a query' }));

    expect(form.getByText('Write the reason.')).toBeInTheDocument();
    expect(sent(takePaymentClaimStepRoute)).toHaveLength(0);
  });

  it('refuses_a_note_that_states_an_amount', async () => {
    const { sent } = await open(CLAIM, 'client', { claim: detail({ actions: ['query'] }) });

    await userEvent.click(await screen.findByRole('button', { name: 'Raise a query' }));
    const form = within(await screen.findByRole('dialog', { name: 'Raise a query' }));
    await userEvent.type(form.getByLabelText('Reason'), 'Why AED 1,250,000?');
    await userEvent.click(form.getByRole('button', { name: 'Raise a query' }));

    expect(form.getByText(/Leave amounts out/)).toBeInTheDocument();
    expect(sent(takePaymentClaimStepRoute)).toHaveLength(0);
  });

  it('needs_the_due_day_to_submit', async () => {
    const { sent } = await open(CLAIM, 'contractor', {
      claim: detail({ stage: 'draft', dueOn: null, daysLate: 0, actions: ['submit'] }),
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Submit' }));
    const form = within(await screen.findByRole('dialog', { name: 'Submit' }));
    await userEvent.click(form.getByRole('button', { name: 'Submit' }));
    expect(form.getByText('Choose the day.')).toBeInTheDocument();

    await userEvent.type(form.getByLabelText('Payment due on'), '2027-02-01');
    await userEvent.click(form.getByRole('button', { name: 'Submit' }));

    await waitFor(() => {
      expect(sent(takePaymentClaimStepRoute)[0]?.body).toEqual({
        action: 'submit',
        dueOn: '2027-02-01',
      });
    });
  });

  it('shows_the_contractor_its_amount_and_changes_it_on_the_version_seen', async () => {
    const { sent } = await open(CLAIM, 'contractor', { amountMinor: 123_456_700 });

    const card = within(await screen.findByRole('region', { name: 'Claimed amount' }));
    expect(card.getByText(/1,234,567\.00/)).toBeInTheDocument();
    await userEvent.click(card.getByRole('button', { name: 'Change the amount' }));
    const form = within(await screen.findByRole('dialog', { name: 'Change the amount' }));
    await userEvent.clear(form.getByLabelText('Amount (AED)'));
    await userEvent.type(form.getByLabelText('Amount (AED)'), '2,000.50');
    await userEvent.click(form.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(putPaymentClaimAmountRoute)[0]).toMatchObject({
        body: { currency: 'AED', amountMinor: 200_050 },
        ifMatch: 2,
      });
    });
  });

  it('records_a_first_amount_without_a_version', async () => {
    const { sent } = await open(CLAIM, 'contractor', { amountMinor: 'not-entered' });

    await userEvent.click(await screen.findByRole('button', { name: 'Record the amount' }));
    const form = within(await screen.findByRole('dialog', { name: 'Record the amount' }));
    await userEvent.type(form.getByLabelText('Amount (AED)'), '10');
    await userEvent.click(form.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(putPaymentClaimAmountRoute)[0]).toEqual({
        params: { projectId: TEST_PROJECT.projectId, claimId: CLAIM_ID },
        body: { currency: 'AED', amountMinor: 1000 },
      });
    });
  });

  it('closes_the_dialog_once_a_first_amount_is_saved', async () => {
    await open(`${REGISTER}/${CLAIM_ID}`, 'contractor', { amountMinor: 'not-entered' });
    await userEvent.click(await screen.findByRole('button', { name: 'Record the amount' }));
    const form = within(await screen.findByRole('dialog', { name: 'Record the amount' }));
    await userEvent.type(form.getByRole('textbox'), '120.50');
    await userEvent.click(form.getByRole('button', { name: 'Save' }));
    // Only once the saved amount shows: the dialog must not come back with it.
    expect(await screen.findByRole('button', { name: 'Change the amount' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leaves_no_trace_of_an_amount_the_server_refuses', async () => {
    const { sent } = await open(CLAIM, 'contractor');

    await heading();
    await waitFor(() => {
      expect(sent(getPaymentClaimAmountRoute)).toHaveLength(1);
    });
    expect(screen.queryByRole('region', { name: 'Claimed amount' })).not.toBeInTheDocument();
  });

  it('keeps_no_amount_once_the_page_is_left', async () => {
    const { sent, router } = await open(CLAIM, 'contractor', { amountMinor: 123_456_700 });
    await screen.findByRole('region', { name: 'Claimed amount' });

    router.history.push(REGISTER);
    await screen.findByRole('table', { name: 'Payment claims' });
    router.history.push(CLAIM);
    await screen.findByRole('region', { name: 'Claimed amount' });

    // A cached amount would be drawn again without asking, and unseen by the audit log.
    expect(sent(getPaymentClaimAmountRoute)).toHaveLength(2);
  });

  it('reads_as_a_missing_page_to_a_person_the_server_refuses', async () => {
    await open(CLAIM, 'client', { isClaimRefused: true });

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
  });
});
