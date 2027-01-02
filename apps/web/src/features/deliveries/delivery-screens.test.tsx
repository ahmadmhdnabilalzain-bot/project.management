import { type Delivery, deliveryChoicesSchema, deliverySchema } from '@pm/contracts';
import { focusManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  delivery,
  DELIVERY_CHOICES,
  DELIVERY_ID,
  deliveryServer,
  file,
  LINE_ID,
  PACKAGE_ID,
  SUBMITTAL_ID,
} from '../../test/delivery-server';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { sent } from '../../test/inspection-server';
import { renderApp } from '../../test/render-app';

const LIST = `/projects/${TEST_PROJECT.projectId}/deliveries`;
const ONE = `${LIST}/${DELIVERY_ID}`;

describe('the fake delivery records', () => {
  it('are_what_the_contract_says', () => {
    deliverySchema.strict().parse(delivery());
    deliveryChoicesSchema.strict().parse(DELIVERY_CHOICES);
  });
});

describe('the delivery log', () => {
  it('lists_a_late_delivery_with_a_link_to_its_page', async () => {
    await renderApp({ path: LIST, apiClient: deliveryServer(delivery()).client });
    expect(await screen.findByRole('link', { name: 'DEL-TWR-0001' })).toHaveAttribute('href', ONE);
    const row = within(screen.getByRole('list', { name: 'Deliveries' }));
    expect(row.getByText('Late')).toBeInTheDocument();
    expect(row.getByText('1 without an approved material')).toBeInTheDocument();
  });

  it('narrows_the_list_by_who_holds_it_by_material_and_by_day_and_clears', async () => {
    const user = userEvent.setup();
    const { client, call } = deliveryServer(delivery());
    await renderApp({ path: LIST, apiClient: client });
    const filters = within(await screen.findByRole('group', { name: 'Filters' }));
    const asked = () => sent(call, 'listDeliveries').at(-1) as { query: object } | undefined;
    await user.selectOptions(
      await filters.findByLabelText('Held by'),
      '00000000-0000-4000-8000-0000000000a2',
    );
    await user.selectOptions(filters.getByLabelText('Approved material'), 'unlinked');
    await user.selectOptions(filters.getByLabelText('Show'), 'late');
    await user.type(filters.getByLabelText('Expected from'), '2027-03-01');
    await user.type(filters.getByLabelText('Expected to'), '2027-03-31');
    await waitFor(() => {
      expect(asked()?.query).toMatchObject({
        holderOrgId: '00000000-0000-4000-8000-0000000000a2',
        approvalState: 'unlinked',
        late: 'true',
        from: '2027-03-01',
        to: '2027-03-31',
      });
    });
    await user.click(filters.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => {
      expect(filters.getByLabelText('Held by')).toHaveValue('');
    });
    expect(filters.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
    // A choice of one thing is no choice: no work filter where the list stands on one or none.
    expect(filters.queryByLabelText('Work')).not.toBeInTheDocument();
  });

  it('offers_no_new_delivery_to_a_reader', async () => {
    const reader = { ...DELIVERY_CHOICES, mayCreate: false };
    await renderApp({ path: LIST, apiClient: deliveryServer(delivery(), reader).client });
    await screen.findByRole('link', { name: 'DEL-TWR-0001' });
    expect(screen.queryByRole('button', { name: 'New delivery' })).not.toBeInTheDocument();
  });

  it('records_a_delivery_with_the_chosen_material', async () => {
    const user = userEvent.setup();
    const { client, call } = deliveryServer(delivery());
    await renderApp({ path: LIST, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'New delivery' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    expect(dialog.getAllByText('Fill this in correctly').length).toBeGreaterThan(0);
    expect(sent(call, 'createDelivery')).toHaveLength(0);

    await user.type(dialog.getByLabelText('Supplier'), 'Gulf Steel');
    // A mark goes once its field is right, without another try to save.
    expect(dialog.getByLabelText('Supplier')).not.toHaveAttribute('aria-invalid', 'true');
    await user.selectOptions(dialog.getByLabelText('Work package'), PACKAGE_ID);
    await user.type(dialog.getByLabelText('Expected on'), '2027-03-01');
    await user.type(dialog.getByLabelText('Description'), 'Rebar');
    await user.type(dialog.getByLabelText('Expected quantity'), '12.5');
    await user.type(dialog.getByLabelText('Unit'), 't');
    await user.selectOptions(dialog.getByLabelText('Approved material'), SUBMITTAL_ID);
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent(call, 'createDelivery')).toHaveLength(1);
    });
    expect(sent(call, 'createDelivery')[0]).toMatchObject({
      body: {
        supplierName: 'Gulf Steel',
        wbsNodeId: PACKAGE_ID,
        expectedOn: '2027-03-01',
        lines: [
          { description: 'Rebar', uom: 't', expectedQty: 12.5, materialSubmittalId: SUBMITTAL_ID },
        ],
      },
    });
  });

  it('receives_only_what_was_counted_at_the_version_read', async () => {
    const user = userEvent.setup();
    const { client, call } = deliveryServer(delivery());
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Receive' }));
    const dialog = within(screen.getByRole('dialog'));
    const confirm = dialog.getByRole('button', { name: 'Confirm receipt' });
    await user.click(confirm);
    // An empty field is not a count of zero.
    expect(dialog.getByText('Fill this in correctly')).toBeInTheDocument();
    expect(sent(call, 'receiveDelivery')).toHaveLength(0);

    await user.type(dialog.getByLabelText('Received quantity (kg)'), '980');
    await user.click(confirm);
    await waitFor(() => {
      expect(sent(call, 'receiveDelivery')[0]).toMatchObject({
        ifMatch: 3,
        body: { lines: [{ lineId: LINE_ID, receivedQty: 980 }] },
      });
    });
  });

  it('shows_a_reader_the_delivery_and_no_command', async () => {
    const record = delivery({ canEdit: false });
    await renderApp({ path: ONE, apiClient: deliveryServer(record).client });
    expect(await screen.findByText('Rebar 16 mm')).toBeInTheDocument();
    for (const name of ['Receive', 'Change', 'Cancel delivery', 'Add file']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('keeps_a_restricted_link_when_something_else_is_changed', async () => {
    const user = userEvent.setup();
    const record = delivery();
    const lines = record.lines.map((line) => ({ ...line, material: { submittal: null } }));
    const { client, call } = deliveryServer(delivery({ lines }));
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Change' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('option', { name: 'Linked submittal (restricted)' })).toHaveProperty(
      'selected',
      true,
    );
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent(call, 'putDelivery')[0]).toMatchObject({
        body: { lines: [{ keepMaterialOf: LINE_ID }] },
      });
    });
  });

  it('saves_at_the_version_the_person_had_in_front_of_them', async () => {
    const user = userEvent.setup();
    let record = delivery();
    const { client, call } = deliveryServer(record);
    const answer = call.getMockImplementation();
    call.mockImplementation((route, options) =>
      route.operationId === 'getDelivery'
        ? Promise.resolve({ status: 200, data: record })
        : (answer?.(route, options) ?? Promise.reject(new Error(route.operationId))),
    );
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Change' }));
    // A colleague saves meanwhile, and the page reads the record again.
    record = delivery({ rowVersion: 4, supplierName: 'Emirates Steel' });
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await screen.findByRole('heading', { level: 1, name: /Emirates Steel/ });
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent(call, 'putDelivery')[0]).toMatchObject({
        ifMatch: 3,
        body: { supplierName: 'Gulf Steel' },
      });
    });
    focusManager.setFocused(undefined);
  });

  it('lets_the_recorder_add_the_photo_of_the_note', async () => {
    await renderApp({
      path: ONE,
      apiClient: deliveryServer(delivery()).client,
      permissions: ['delivery:view', 'attachment:add'],
    });
    expect(await screen.findByRole('button', { name: 'Add file' })).toBeInTheDocument();
  });

  it('says_that_a_refused_change_was_not_made_and_not_that_the_page_failed', async () => {
    const user = userEvent.setup();
    const { client, call } = deliveryServer(delivery());
    const answer = call.getMockImplementation();
    call.mockImplementation((route, options) =>
      route.operationId === 'cancelDelivery'
        ? Promise.reject(new Error('refused'))
        : (answer?.(route, options) ?? Promise.reject(new Error(route.operationId))),
    );
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Cancel delivery' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText('Reason for cancelling'), 'Twice.');
    await user.click(dialog.getByRole('button', { name: 'Cancel delivery' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent('Nothing was changed.');
  });

  it.each([
    ['a_reader_who_may_attach_elsewhere', false, ['delivery:view', 'attachment:add']],
    ['a_recorder_without_the_right_to_attach', true, ['delivery:view']],
  ])('offers_no_upload_to_%s', async (_, canEdit, permissions) => {
    const { client } = deliveryServer(delivery({ canEdit }));
    await renderApp({ path: ONE, apiClient: client, permissions });
    await screen.findByText('No file yet.');
    expect(screen.queryByRole('button', { name: 'Add file' })).not.toBeInTheDocument();
  });

  it('offers_a_download_of_clean_files_only', async () => {
    const files = [file('note.jpg', 'clean'), file('goods.jpg', 'quarantined')];
    const { client } = deliveryServer(delivery(), DELIVERY_CHOICES, {
      listAttachments: { items: files, nextCursor: null },
    });
    await renderApp({ path: ONE, apiClient: client });
    await screen.findByText('goods.jpg');
    expect(screen.getAllByRole('button', { name: /^Download/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Download note.jpg' })).toBeInTheDocument();
  });

  it('takes_a_quantity_written_in_arabic_digits', async () => {
    const user = userEvent.setup();
    const { client, call } = deliveryServer(delivery());
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Receive' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText('Received quantity (kg)'), '٩٨٠٫٥');
    await user.click(dialog.getByRole('button', { name: 'Confirm receipt' }));
    await waitFor(() => {
      expect(sent(call, 'receiveDelivery')[0]).toMatchObject({
        body: { lines: [{ receivedQty: 980.5 }] },
      });
    });
  });

  it.each([
    ['register', LIST, 'listDeliveries'],
    ['record', ONE, 'getDelivery'],
  ])('says_once_that_the_%s_is_not_open_to_the_person', async (_, path, operation) => {
    const { client, call } = deliveryServer(delivery());
    call.mockImplementation((route) =>
      Promise.reject(refusal(403, 'FORBIDDEN', route.operationId || operation)),
    );
    await renderApp({ path, apiClient: client });
    expect(
      await screen.findByRole('heading', { name: 'Deliveries are not open to you' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  const bare = {
    id: LINE_ID,
    lineNo: 1,
    description: 'Rebar 16 mm',
    uom: 'kg',
    expectedQty: 1000,
    receivedQty: 1000,
    overDelivered: false,
    batchNo: null,
    state: 'received',
    material: null,
    inspection: null,
  } as const;
  const received = (line: Delivery['lines'][number], canInspect = true) =>
    delivery({ status: 'received', late: false, canEdit: false, canInspect, lines: [line] });

  it('names_the_material_of_a_line_received_without_one', async () => {
    const user = userEvent.setup();
    const { client, call } = deliveryServer(received(bare));
    await renderApp({ path: ONE, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'Name the material (line 1)' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.selectOptions(dialog.getByLabelText('Approved material'), SUBMITTAL_ID);
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent(call, 'nameDeliveryLineMaterial')[0]).toMatchObject({
        params: { lineId: LINE_ID },
        body: { materialSubmittalId: SUBMITTAL_ID },
        ifMatch: 3,
      });
    });
  });

  it.each([
    ['a_reader', received(bare, false)],
    ['a_line_that_names_its_material', received({ ...bare, material: { submittal: null } })],
    ['a_line_under_inspection', received({ ...bare, state: 'awaiting_inspection' })],
  ])('offers_no_material_naming_to_%s', async (_, record) => {
    await renderApp({ path: ONE, apiClient: deliveryServer(record).client });
    await screen.findByText('Rebar 16 mm');
    expect(screen.queryByRole('button', { name: /^Name the material/ })).not.toBeInTheDocument();
  });
});
