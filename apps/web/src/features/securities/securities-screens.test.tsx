import {
  createBondRoute,
  endBondRoute,
  extendBondRoute,
  getBondRoute,
  getBondValueRoute,
  listBondsRoute,
  putBondValueRoute,
  type BondDetail,
  type BondValue,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient, CallOptions } from '../../api/client';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/bonds`;
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000000${tail}`;

const BOND: BondDetail = {
  id: id('01'),
  contractId: id('c1'),
  contractReference: 'ORD-1',
  kind: 'performance',
  issuerName: 'Harbour Bank',
  issuedOn: '2026-01-01',
  expiresOn: '2026-12-31',
  requiredUntil: null,
  status: 'active',
  daysLeft: 20,
  short: true,
  rowVersion: 3,
  extensions: [],
  endReason: null,
  lastWarningOn: '2026-12-11',
  canEdit: true,
  canEnd: true,
  showsValue: true,
};
/** What a party off the money side is answered. */
const SEEN: BondDetail = { ...BOND, canEdit: false, canEnd: false, showsValue: false };
const VALUE: BondValue = {
  currency: 'AED',
  valueMinor: 25_000_000,
  bondNumber: 'GUAR-1',
  rowVersion: 2,
};

interface Server {
  readonly bond?: BondDetail;
  readonly value?: BondValue;
  readonly refuseChanges?: Error;
}

async function open(path: string, server: Server = {}, language: 'en' | 'ar' = 'en') {
  const bond = server.bond ?? BOND;
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const { operationId } = route;
    const ok = (data: unknown, status = 200) => Promise.resolve({ status, data });
    const notFound = () => Promise.reject(refusal(404, 'NOT_FOUND', operationId));
    switch (operationId) {
      case listBondsRoute.operationId:
        return ok({
          items: [bond],
          truncated: false,
          contractChoices: bond.canEdit
            ? [{ id: bond.contractId, reference: 'ORD-1', title: null }]
            : [],
        });
      case getBondRoute.operationId:
        return options.params?.['bondId'] === bond.id ? ok(bond) : notFound();
      case getBondValueRoute.operationId:
        return server.value ? ok(server.value) : notFound();
      default:
        if (server.refuseChanges) return Promise.reject(server.refuseChanges);
        return ok(bond, operationId === createBondRoute.operationId ? 201 : 200);
    }
  });
  const app = await renderApp({
    path,
    language,
    permissions: ['bond:view'],
    projects: [TEST_PROJECT],
    apiClient: { call } as unknown as ApiClient,
  });
  const sent = (route: RouteContract) =>
    call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

const dialogOf = async (button: string) => {
  await userEvent.click(await screen.findByRole('button', { name: button }));
  return within(screen.getByRole('dialog'));
};

describe('the bond register', () => {
  it('says_when_each_expires_and_that_one_ends_too_soon', async () => {
    await open(REGISTER);

    const rows = within(await screen.findByRole('table', { name: 'Bonds' }));
    const row = (await rows.findByText('Harbour Bank')).closest('tr');
    expect(row).toHaveTextContent('Expires in 20 days');
    expect(row).toHaveTextContent('Ends before it is needed');
    expect(await seriousViolations()).toEqual([]);
  });

  it('records_a_bond_only_once_the_dates_are_in_order', async () => {
    const app = await open(REGISTER);
    const dialog = await dialogOf('Record a bond');

    await userEvent.click(dialog.getByRole('button', { name: 'Record' }));
    expect(dialog.getAllByText('Fill this in.')).toHaveLength(4);
    await userEvent.selectOptions(dialog.getByRole('combobox', { name: /Kind/ }), 'bid');
    await userEvent.type(dialog.getByRole('textbox', { name: /Issued by/ }), 'Harbour Bank');
    await userEvent.type(dialog.getByLabelText(/^Issued on/), '2027-03-01');
    await userEvent.type(dialog.getByLabelText(/^Expires on/), '2027-02-01');
    await userEvent.click(dialog.getByRole('button', { name: 'Record' }));
    expect(dialog.getByText('The expiry date is before the start.')).toBeInTheDocument();
    expect(app.sent(createBondRoute)).toHaveLength(0);

    await userEvent.clear(dialog.getByLabelText(/^Expires on/));
    await userEvent.type(dialog.getByLabelText(/^Expires on/), '2028-02-01');
    await userEvent.click(dialog.getByRole('button', { name: 'Record' }));
    await waitFor(() => {
      expect(app.sent(createBondRoute)).toHaveLength(1);
    });
    expect(app.sent(createBondRoute)[0]?.body).toEqual({
      contractId: BOND.contractId,
      kind: 'bid',
      issuerName: 'Harbour Bank',
      issuedOn: '2027-03-01',
      expiresOn: '2028-02-01',
    });
  });

  it('offers_no_record_button_to_who_has_no_contract_to_record_under', async () => {
    await open(REGISTER, { bond: SEEN }, 'ar');

    expect(await screen.findByRole('table', { name: 'الضمانات' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'تسجيل ضمان' })).not.toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('one bond', () => {
  it('gives_a_party_off_the_money_side_no_amount_and_no_buttons', async () => {
    const app = await open(`${REGISTER}/${BOND.id}`, { bond: SEEN, value: VALUE });
    await screen.findByRole('heading', { level: 1, name: 'Performance bond' });

    expect(screen.queryByRole('region', { name: 'Value' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Extend' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record the end' })).not.toBeInTheDocument();
    expect(app.sent(getBondValueRoute)).toHaveLength(0);
    expect(await seriousViolations()).toEqual([]);
  });

  it('records_the_value_as_whole_fils_against_the_version_seen', async () => {
    const app = await open(`${REGISTER}/${BOND.id}`, { value: VALUE });
    const card = within(await screen.findByRole('region', { name: 'Value' }));
    expect(await card.findByText(/250,000\.00/)).toBeInTheDocument();
    await userEvent.click(card.getByRole('button', { name: 'Change the amounts' }));
    const dialog = within(screen.getByRole('dialog'));
    const value = dialog.getByRole('textbox', { name: /Value/ });

    await userEvent.clear(value);
    await userEvent.type(value, '12,5');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(app.sent(putBondValueRoute)).toHaveLength(0);

    await userEvent.clear(value);
    await userEvent.type(value, '1,250.50');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(app.sent(putBondValueRoute)).toHaveLength(1);
    });
    expect(app.sent(putBondValueRoute)[0]).toMatchObject({
      ifMatch: 2,
      body: { currency: 'AED', valueMinor: 125_050, bondNumber: 'GUAR-1' },
    });
  });

  it('is_extended_only_to_a_later_day', async () => {
    const app = await open(`${REGISTER}/${BOND.id}`);
    const dialog = await dialogOf('Extend');

    await userEvent.type(dialog.getByLabelText(/New expiry date/), '2026-06-01');
    await userEvent.type(dialog.getByRole('textbox', { name: /Reason/ }), 'Works go on');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(dialog.getByText('Choose a date after the present expiry.')).toBeInTheDocument();
    expect(app.sent(extendBondRoute)).toHaveLength(0);

    await userEvent.clear(dialog.getByLabelText(/New expiry date/));
    await userEvent.type(dialog.getByLabelText(/New expiry date/), '2027-06-01');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(app.sent(extendBondRoute)[0]).toMatchObject({
        ifMatch: 3,
        body: { expiresOn: '2027-06-01', reason: 'Works go on' },
      });
    });
  });

  it('keeps_the_dialog_when_the_server_says_the_record_moved_on', async () => {
    const app = await open(`${REGISTER}/${BOND.id}`, {
      refuseChanges: refusal(409, 'STALE_VERSION', 'endBond'),
    });
    const dialog = await dialogOf('Record the end');

    await userEvent.selectOptions(dialog.getByRole('combobox', { name: /How it ended/ }), 'called');
    await userEvent.type(dialog.getByRole('textbox', { name: /Reason/ }), 'Default');
    await userEvent.click(dialog.getByRole('button', { name: 'Record the end' }));

    expect(await dialog.findByText('Not saved')).toBeInTheDocument();
    expect(app.sent(endBondRoute)[0]).toMatchObject({
      ifMatch: 3,
      body: { status: 'called', reason: 'Default' },
    });
  });

  it('is_not_found_when_the_server_does_not_give_it', async () => {
    await open(`${REGISTER}/${id('09')}`);

    expect(await screen.findByRole('heading', { name: /not found/i })).toBeInTheDocument();
  });
});
