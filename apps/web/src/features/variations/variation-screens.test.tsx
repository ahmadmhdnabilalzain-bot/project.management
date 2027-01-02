import {
  createVariationRoute,
  decideWorkflowStepRoute,
  getVariationPriceRoute,
  putVariationPriceRoute,
  submitVariationRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import { fakeVariations, variation, type FakeVariations } from '../../test/fake-variations';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/variations`;
const RECORD = `${REGISTER}/${variation().id}`;
const CONTRACTOR = ['variation:view', 'variation:create'];
const STEP = { stepId: '0190c7a1-0000-7000-8000-00000000c0de', rowVersion: 1 };

async function open(path: string, server: FakeVariations = {}, permissions = CONTRACTOR) {
  const variations = fakeVariations(server);
  const app = await renderApp({ path, permissions, apiClient: variations.client });
  const sent = (route: RouteContract) =>
    variations.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the variation register', () => {
  it('lists_each_variation_with_its_status_and_no_amount', async () => {
    await open(REGISTER);

    const row = await screen.findByRole('row', { name: /VO-0001/ });
    expect(row).toHaveTextContent('Move the substation');
    expect(row).toHaveTextContent('With the consultant');
    expect(document.body).not.toHaveTextContent(/AED|45,000/);
  });

  it('offers_a_new_variation_only_to_who_may_raise_one', async () => {
    await open(REGISTER, {}, ['variation:view']);

    await screen.findByRole('row', { name: /VO-0001/ });
    expect(screen.queryByRole('button', { name: 'New variation' })).not.toBeInTheDocument();
  });

  it('drafts_a_variation_under_a_main_contract', async () => {
    const { sent } = await open(REGISTER);
    await userEvent.click(await screen.findByRole('button', { name: 'New variation' }));
    const dialog = screen.getByRole('dialog', { name: 'New variation' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(sent(createVariationRoute)).toEqual([]);

    await within(dialog).findByRole('option', { name: 'MC-001' });
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Contract/), 'MC-001');
    await userEvent.type(within(dialog).getByLabelText(/^Title in English/), 'Wider door');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Cause/), 'Change of design');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(createVariationRoute)).toHaveLength(1);
    });
    expect(sent(createVariationRoute)[0]?.body).toMatchObject({
      titleEn: 'Wider door',
      titleAr: null,
      cause: 'design_change',
      lang: 'en',
    });
  });
});

describe('one variation', () => {
  it('shows_the_price_to_a_contracting_party', async () => {
    await open(RECORD);

    const price = await screen.findByRole('region', { name: 'Price' });
    expect(price).toHaveTextContent(/45,000\.00/);
  });

  it('tells_a_consultant_only_that_there_is_a_price', async () => {
    const records = [variation({ mayReadPrice: false })];
    const { sent } = await open(RECORD, { records, price: 403 }, ['variation:view']);

    const price = await screen.findByRole('region', { name: 'Price' });
    expect(price).toHaveTextContent('Only the two contracting parties see it.');
    expect(document.body).not.toHaveTextContent(/AED|45,000|40,000/);
    // Never asked for: a refusal in the audit log then means somebody tried.
    expect(sent(getVariationPriceRoute)).toEqual([]);
  });

  it('offers_the_employer_who_reads_a_price_no_way_to_change_it', async () => {
    await open(RECORD, {}, ['variation:view']);

    const price = await screen.findByRole('region', { name: 'Price' });
    expect(price).toHaveTextContent(/45,000\.00/);
    expect(within(price).queryByRole('button')).not.toBeInTheDocument();
  });

  it('records_a_price_in_minor_units', async () => {
    const { sent } = await open(RECORD, {
      records: [variation({ status: 'draft', actions: ['edit', 'submit'] })],
      price: 404,
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Record the price' }));
    const dialog = screen.getByRole('dialog', { name: 'Record the price' });
    await userEvent.type(within(dialog).getByLabelText(/^Quotation/), '-1,250.5');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(putVariationPriceRoute)).toHaveLength(1);
    });
    expect(sent(putVariationPriceRoute)[0]?.body).toMatchObject({
      currency: 'AED',
      quotedMinor: -125_050,
      estimatedMinor: null,
    });
    // The first price turns "none entered" into a price: the dialog must still close.
    // Only once the new price is on the page: before that, a dialog can be gone and come back.
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Price' })).toHaveTextContent(/45,000\.00/);
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('sends_the_command_the_server_offers_with_the_version_seen', async () => {
    const { sent } = await open(RECORD, {
      records: [variation({ status: 'draft', actions: ['submit'] })],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Submit' }));
    const dialog = screen.getByRole('dialog', { name: 'Submit' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));

    await waitFor(() => {
      expect(sent(submitVariationRoute)).toHaveLength(1);
    });
    expect(sent(submitVariationRoute)[0]?.ifMatch).toBe(3);
  });

  it('asks_why_before_sending_back', async () => {
    const { sent } = await open(RECORD, {
      records: [variation({ openStep: STEP })],
      price: 403,
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Send back' }));
    expect(sent(decideWorkflowStepRoute)).toEqual([]);

    await userEvent.type(screen.getByLabelText(/^Comment/), 'Show the route.');
    await userEvent.click(screen.getByRole('button', { name: 'Send back' }));
    await waitFor(() => {
      expect(sent(decideWorkflowStepRoute)).toHaveLength(1);
    });
    expect(sent(decideWorkflowStepRoute)[0]?.body).toEqual({
      outcome: 'revise_and_resubmit',
      comment: 'Show the route.',
    });
  });

  it.each([
    [true, 0],
    [false, 1],
  ])(
    'offers_the_consultant_rejection_only_without_a_price_(priced: %s)',
    async (hasCost, count) => {
      await open(RECORD, { records: [variation({ hasCost, openStep: STEP })], price: 403 });

      await screen.findByRole('button', { name: 'Send back' });
      expect(screen.queryAllByRole('button', { name: 'Reject' })).toHaveLength(count);
    },
  );

  it('offers_the_owner_no_decision_until_a_variation_can_be_signed', async () => {
    await open(RECORD, { records: [variation({ status: 'awaiting_owner', openStep: STEP })] });

    expect(await screen.findByText(/cannot be signed yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Agree/ })).not.toBeInTheDocument();
  });
});
