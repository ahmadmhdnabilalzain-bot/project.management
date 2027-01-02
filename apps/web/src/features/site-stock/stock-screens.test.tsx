import { inspectionChoiceListSchema, stockBalanceSchema, stockMovementSchema } from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  balance,
  delivery,
  DELIVERY_CHOICES,
  DELIVERY_ID,
  deliveryServer,
  INSPECTION_ID,
  LINE_ID,
  MOVEMENT,
  PACKAGE_ID,
} from '../../test/delivery-server';
import { TEST_PROJECT } from '../../test/fake-api';
import { sent } from '../../test/inspection-server';
import { renderApp } from '../../test/render-app';

const STOCK = `/projects/${TEST_PROJECT.projectId}/site-stock`;
const ONE = `/projects/${TEST_PROJECT.projectId}/deliveries/${DELIVERY_ID}`;
const CHOICES = { items: [{ id: INSPECTION_ID, ref: 'MIR-0001', result: 'open' as const }] };

const server = (row = balance(), record = delivery()) =>
  deliveryServer(record, DELIVERY_CHOICES, {
    listSiteStock: { items: [row], nextCursor: null },
    getSiteStockLedger: { items: [MOVEMENT], nextCursor: null },
    getDeliveryLineInspectionChoices: CHOICES,
  });

const open = (row = balance()) => {
  const fake = server(row);
  return renderApp({ path: STOCK, apiClient: fake.client }).then(() => fake);
};

describe('the fake stock records', () => {
  it('are_what_the_contract_says', () => {
    stockBalanceSchema.strict().parse(balance());
    stockMovementSchema.strict().parse(MOVEMENT);
    inspectionChoiceListSchema.strict().parse(CHOICES);
  });
});

describe('the site stock page', () => {
  it('shows_each_material_with_what_is_on_hand_and_its_movements', async () => {
    const user = userEvent.setup();
    await open();
    const list = within(await screen.findByRole('list', { name: 'Site stock' }));
    expect(list.getByText('SUB-0001 · Rebar')).toBeInTheDocument();
    expect(list.getByText('100 kg')).toBeInTheDocument();
    expect(list.getByText('20 kg')).toBeInTheDocument();
    await user.click(list.getByRole('button', { name: 'Show movements' }));
    expect(await list.findByText('Level 3 slab')).toBeInTheDocument();
    expect(list.getByText('-30 kg')).toBeInTheDocument();
  });

  it('issues_only_a_counted_quantity_to_a_chosen_package', async () => {
    const user = userEvent.setup();
    const { call } = await open();
    await user.click(await screen.findByRole('button', { name: 'Issue SUB-0001 · Rebar' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Record issue' }));
    expect(dialog.getAllByText('Fill this in correctly')).toHaveLength(2);
    expect(sent(call, 'issueSiteStock')).toHaveLength(0);

    await user.type(dialog.getByLabelText('Quantity (kg)'), '١٢٫٥');
    await user.selectOptions(dialog.getByLabelText('Work package'), PACKAGE_ID);
    await user.click(dialog.getByRole('button', { name: 'Record issue' }));
    await waitFor(() => {
      expect(sent(call, 'issueSiteStock')[0]).toMatchObject({
        body: { quantity: 12.5, wbsNodeId: PACKAGE_ID },
        idempotencyKey: expect.any(String) as string,
      });
    });
  });

  it('corrects_with_a_kind_and_a_reason_long_enough', async () => {
    const user = userEvent.setup();
    const { call } = await open();
    await user.click(await screen.findByRole('button', { name: 'Correct SUB-0001 · Rebar' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText('Change (kg)'), '-5');
    await user.selectOptions(dialog.getByLabelText('What kind of correction'), 'count_correction');
    await user.type(dialog.getByLabelText('Reason (at least 10 characters)'), 'short');
    await user.click(dialog.getByRole('button', { name: 'Record correction' }));
    expect(sent(call, 'adjustSiteStock')).toHaveLength(0);

    await user.type(dialog.getByLabelText('Reason (at least 10 characters)'), ' after recount');
    await user.click(dialog.getByRole('button', { name: 'Record correction' }));
    await waitFor(() => {
      expect(sent(call, 'adjustSiteStock')[0]).toMatchObject({
        body: { delta: -5, kind: 'count_correction', reason: 'short after recount' },
      });
    });
  });

  it('offers_a_reader_no_movement', async () => {
    await open(balance({ canIssue: false, canAdjust: false }));
    await screen.findByText('SUB-0001 · Rebar');
    expect(screen.queryByRole('button', { name: /^Issue / })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Correct / })).not.toBeInTheDocument();
  });
});

describe('a received delivery line', () => {
  const received = (state: 'received' | 'quarantined') => {
    const base = delivery();
    return delivery({
      status: 'received',
      receivedOn: '2026-12-02',
      late: false,
      canEdit: false,
      canInspect: true,
      lines: base.lines.map((line) => ({ ...line, receivedQty: 1000, state })),
    });
  };

  it('is_linked_to_an_inspection_at_the_version_read', async () => {
    const user = userEvent.setup();
    const { client, call } = server(balance(), received('received'));
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Link inspection (line 1)' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.selectOptions(await dialog.findByLabelText('Material inspection'), INSPECTION_ID);
    await user.click(dialog.getByRole('button', { name: 'Link' }));
    await waitFor(() => {
      expect(sent(call, 'linkDeliveryLineInspection')[0]).toMatchObject({
        ifMatch: 3,
        params: { lineId: LINE_ID },
        body: { inspectionId: INSPECTION_ID },
      });
    });
    // The line is no longer one to link: asking again for its choices would only be refused.
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(sent(call, 'getDeliveryLineInspectionChoices')).toHaveLength(1);
  });

  it('is_returned_only_with_a_reason_once_quarantined', async () => {
    const user = userEvent.setup();
    const { client, call } = server(balance(), received('quarantined'));
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Return or scrap (line 1)' }));
    const dialog = within(screen.getByRole('dialog'));
    const confirm = dialog.getByRole('button', { name: 'Record' });
    expect(confirm).toBeDisabled();
    await user.selectOptions(dialog.getByLabelText('What happened to them'), 'returned');
    await user.type(dialog.getByLabelText('Reason'), 'Rusted bars');
    await user.click(confirm);
    await waitFor(() => {
      expect(sent(call, 'disposeDeliveryLine')[0]).toMatchObject({
        body: { disposition: 'returned', reason: 'Rusted bars' },
      });
    });
  });
});
