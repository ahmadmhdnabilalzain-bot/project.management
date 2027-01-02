import {
  inspectionChoicesSchema,
  inspectionDetailSchema,
  type InspectionDetail,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import {
  CHOICES,
  DELIVERY,
  MATERIAL_CHOICES,
  materialInspection,
} from '../../test/fake-inspections';
import { materialServer, sent } from '../../test/inspection-server';
import { renderApp } from '../../test/render-app';

const LIST = `/projects/${TEST_PROJECT.projectId}/quality/materials`;

describe('the fake material records', () => {
  it('are_what_the_contract_says', () => {
    inspectionDetailSchema.strict().parse(materialInspection());
    inspectionChoicesSchema.strict().parse(MATERIAL_CHOICES);
  });
});

describe('the material inspections', () => {
  it('has_its_own_register_and_menu_entry', async () => {
    await renderApp({
      path: LIST,
      apiClient: materialServer(materialInspection(), []).client,
      // The storekeeper's rights: material and none of the work inspections.
      permissions: ['mir:view'],
    });
    expect(await screen.findByText('No material inspections')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Quality' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Material inspections' }).length).toBeGreaterThan(0);
  });

  it('links_each_request_to_its_own_page', async () => {
    await renderApp({ path: LIST, apiClient: materialServer(materialInspection()).client });
    const record = materialInspection();
    expect(await screen.findByRole('link', { name: record.ref })).toHaveAttribute(
      'href',
      `${LIST}/${record.id}`,
    );
  });

  const fill = async () => {
    const user = userEvent.setup();
    const fake = materialServer(materialInspection({ status: 'draft' }), []);
    await renderApp({ path: LIST, apiClient: fake.client });
    await user.click(await screen.findByRole('button', { name: 'New request' }));
    const dialog = within(screen.getByRole('dialog'));
    const pick = (label: string, index = 1) => {
      const select = dialog.getByLabelText(label);
      return user.selectOptions(select, within(select).getAllByRole('option')[index] ?? '');
    };
    const type = (label: string, words: string) => user.type(dialog.getByLabelText(label), words);
    await pick('Discipline');
    await pick('Work package');
    await pick('Place');
    await type('Brand', 'Al Noor');
    await type('Quantity', '12.5');
    await type('Unit', 'm3');
    await pick('Was anything damaged?');
    await type('What is to be inspected, and why', 'Sand.');
    const save = () => user.click(dialog.getByRole('button', { name: 'Save draft' }));
    return { user, dialog, pick, type, save, ...fake };
  };

  it('sends_the_delivery_with_the_chosen_approval', async () => {
    const { user, pick, type, save, call, dialog } = await fill();
    // Typed before the choice was made, and no longer wanted after it: neither is sent.
    await type('Why there is no approved submittal', 'None yet.');
    await user.selectOptions(dialog.getByLabelText('Was anything damaged?'), 'yes');
    await type('The damage', 'Torn.');
    await user.selectOptions(dialog.getByLabelText('Was anything damaged?'), 'no');
    await pick('Approved material submittal');
    expect(dialog.queryByLabelText('Why there is no approved submittal')).not.toBeInTheDocument();
    await save();
    await waitFor(() => {
      expect(sent(call, 'createMaterialInspectionRequest')[0]).toMatchObject({
        body: {
          material: {
            materialSubmittalId: MATERIAL_CHOICES.materialSubmittals?.[0]?.id,
            brand: 'Al Noor',
            quantity: 12.5,
            uom: 'm3',
            damageFound: false,
          },
        },
      });
    });
    const [options] = sent(call, 'createMaterialInspectionRequest');
    expect(options).not.toHaveProperty('body.material.noMasReason');
    expect(options).not.toHaveProperty('body.material.damageNotes');
    expect(sent(call, 'createInspectionRequest')).toHaveLength(0);
  });

  it('asks_why_where_no_approval_is_named_and_what_where_damage_is_found', async () => {
    const { user, dialog, save, type, call } = await fill();
    await user.selectOptions(dialog.getByLabelText('Was anything damaged?'), 'yes');
    await save();
    expect(sent(call, 'createMaterialInspectionRequest')).toHaveLength(0);
    await type('Why there is no approved submittal', 'Sand needs none.');
    await save();
    expect(sent(call, 'createMaterialInspectionRequest')).toHaveLength(0);
    await type('The damage', 'Two bags torn.');
    await save();
    await waitFor(() => {
      expect(sent(call, 'createMaterialInspectionRequest')[0]).toMatchObject({
        body: {
          material: {
            noMasReason: 'Sand needs none.',
            damageFound: true,
            damageNotes: 'Two bags torn.',
          },
        },
      });
    });
  });

  it('refuses_a_quantity_the_server_would_refuse', async () => {
    const { user, dialog, save, type, call } = await fill();
    await type('Why there is no approved submittal', 'None.');
    await user.clear(dialog.getByLabelText('Quantity'));
    await type('Quantity', '0');
    await save();
    expect(sent(call, 'createMaterialInspectionRequest')).toHaveLength(0);
    expect(dialog.getByText(/Give a number above zero/)).toBeInTheDocument();
  });
});

describe('the submittal a request names', () => {
  const opened = async (mayOpen: boolean) => {
    const record = materialInspection({
      material: { ...DELIVERY, submittal: { ref: 'MT1-MAS-ST-0004', mayOpen } },
    });
    await renderApp({ path: `${LIST}/${record.id}`, apiClient: materialServer(record, []).client });
    return screen.findByText('MT1-MAS-ST-0004');
  };

  it('is a link for whoever may view submittals', async () => {
    expect((await opened(true)).closest('a')).toHaveAttribute(
      'href',
      expect.stringContaining('/document-control/submittals/'),
    );
  });

  it('is plain text for whoever may not', async () => {
    expect((await opened(false)).closest('a')).toBeNull();
  });
});

describe('a role that views no submittal', () => {
  it('is_offered_no_list_and_told_why', async () => {
    const user = userEvent.setup();
    const { client, call } = materialServer(materialInspection(), []);
    // The server names no list for such a role, as its choices for work requests name none.
    call.mockImplementation((route) =>
      Promise.resolve({
        status: 200,
        data:
          route.operationId === 'getMaterialInspectionChoices'
            ? CHOICES
            : { items: [], nextCursor: null },
      }),
    );
    await renderApp({ path: LIST, apiClient: client });
    await user.click(await screen.findByRole('button', { name: 'New request' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByLabelText('Approved material submittal')).not.toBeInTheDocument();
    expect(dialog.getByText(/Your role does not pick submittals/)).toBeInTheDocument();
  });
});

describe('one material inspection', () => {
  const open = async (record: InspectionDetail, language?: 'ar') => {
    const fake = materialServer(record);
    await renderApp({
      path: `${LIST}/${record.id}`,
      apiClient: fake.client,
      ...(language ? { language } : {}),
    });
    return fake;
  };

  it('shows_the_delivery_and_reads_and_changes_through_the_material_routes', async () => {
    const user = userEvent.setup();
    const record = materialInspection({ status: 'draft', actions: ['edit', 'move'] });
    const { call } = await open(record);
    expect(await screen.findByText(DELIVERY.brand)).toBeInTheDocument();
    expect(screen.getByText('12.5 m3')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'MT1-MAS-ST-0004' })).toHaveAttribute(
      'href',
      `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${String(DELIVERY.materialSubmittalId)}`,
    );
    await user.click(await screen.findByRole('button', { name: 'Change' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Save draft' }),
    );
    await waitFor(() => {
      expect(sent(call, 'editMaterialInspectionRequest')[0]).toMatchObject({
        body: { material: { brand: DELIVERY.brand, quantity: DELIVERY.quantity } },
      });
    });
    expect(sent(call, 'getInspectionRequest')).toHaveLength(0);
  });

  it('sends_no_delivery_once_the_request_has_been_sent', async () => {
    const user = userEvent.setup();
    const { call } = await open(materialInspection({ status: 'returned', actions: ['edit'] }));
    await user.click(await screen.findByRole('button', { name: 'Change' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByLabelText('Brand')).not.toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => {
      expect(sent(call, 'editMaterialInspectionRequest')).toHaveLength(1);
    });
    expect(sent(call, 'editMaterialInspectionRequest')[0]).not.toHaveProperty('body.material');
  });

  it('shows_the_client_no_delivery', async () => {
    await open(
      materialInspection({
        material: undefined,
        isStatusOnly: true,
        isInvolved: false,
        checklist: [],
        slots: [],
        noItpReason: null,
      }),
    );
    expect(await screen.findByText(/sees the status and the result/)).toBeInTheDocument();
    expect(screen.queryByText('Brand')).not.toBeInTheDocument();
  });

  it('names_the_delivery_in_arabic', async () => {
    await open(materialInspection(), 'ar');
    expect(await screen.findByText('العلامة التجارية')).toBeInTheDocument();
    expect(screen.getByText('الكمية')).toBeInTheDocument();
  });
});
