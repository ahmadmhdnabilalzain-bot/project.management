import {
  addContractPartyRoute,
  appendContractDateRoute,
  createContractRoute,
  getContractValueRoute,
  listContractPartyChoicesRoute,
  putContractValueRoute,
  removeContractPartyRoute,
  updateContractRoute,
  type ContractPartyChoice,
  type ContractValueView,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { contractRow, id, party } from '../../test/fake-contracts';
import { fakeContracts, type FakeContracts } from '../../test/fake-contracts-api';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/contracts`;
const CLIENT = party({
  participantId: id('a1'),
  organisationName: 'Cedar Developments',
  organisationNameAr: 'سيدار للتطوير',
  organisationId: id('o1'),
});
const BUILDER = party({
  participantId: id('a2'),
  role: 'contractor',
  organisationName: 'Ironbark',
  organisationNameAr: 'أيرنبارك',
  organisationId: id('o2'),
});
const ENGINEER = party({
  participantId: id('a3'),
  role: 'engineer',
  organisationName: 'Keystone',
  organisationNameAr: null,
  organisationId: id('o3'),
});
const LIFTER = party({
  participantId: id('a4'),
  role: 'contractor',
  organisationName: 'Skyhollow Lifts',
  organisationNameAr: null,
  organisationId: id('o4'),
});

const MAIN = contractRow({
  id: id('1'),
  reference: 'CTR-001',
  isPrimary: true,
  parties: [CLIENT, BUILDER, ENGINEER],
});
const LIFTS = contractRow({
  id: id('2'),
  reference: 'CTR-002',
  title: 'Passenger lifts',
  kind: 'subcontract',
  parentContractId: MAIN.id,
  contractForm: null,
  pricingBasis: null,
  parties: [{ ...BUILDER, role: 'employer' }, LIFTER],
});
const value: ContractValueView = {
  currency: 'AED',
  contractSumMinor: 8_400_000_000,
  contractSumAedMinor: 8_400_000_000,
  rowVersion: 2,
};

const choice = (changes: Partial<ContractPartyChoice>): ContractPartyChoice => ({
  participantId: id('a1'),
  organisationId: id('o1'),
  organisationName: 'Cedar Developments',
  organisationNameAr: null,
  partyClass: 'developer',
  accessMode: 'user',
  ...changes,
});
const CHOICES = [
  choice({}),
  choice({
    participantId: id('a2'),
    organisationId: id('o2'),
    organisationName: 'Ironbark',
    partyClass: 'contractor',
  }),
  choice({
    participantId: id('a3'),
    organisationId: id('o3'),
    organisationName: 'Keystone',
    partyClass: 'consultant',
  }),
  choice({
    participantId: id('a4'),
    organisationId: id('o4'),
    organisationName: 'Skyhollow Lifts',
    partyClass: 'subcontractor',
    accessMode: 'record_only',
  }),
];

/** Each party of the project: what it may do, and which company it is on these contracts. */
const AS = {
  client: {
    organisationId: CLIENT.organisationId,
    partyType: 'developer',
    permissions: ['contract:view', 'contract:create', 'contract:edit', 'contract:view_value'],
  },
  consultant: {
    organisationId: ENGINEER.organisationId,
    partyType: 'supervision_consultant',
    permissions: ['contract:view'],
  },
  contractor: {
    organisationId: BUILDER.organisationId,
    partyType: 'main_contractor',
    permissions: ['contract:view', 'contract:create', 'contract:edit', 'contract:view_value'],
  },
} as const;

async function open(
  path: string,
  who: keyof typeof AS,
  server: FakeContracts = {},
  language: 'en' | 'ar' = 'en',
) {
  const contracts = fakeContracts({ contracts: [LIFTS, MAIN], choices: CHOICES, ...server });
  const { organisationId, partyType, permissions } = AS[who];
  const app = await renderApp({
    path,
    language,
    permissions,
    projects: [{ ...TEST_PROJECT, partyType, organisationId }],
    apiClient: contracts.client,
  });
  const sent = (route: RouteContract) =>
    contracts.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

const main = `${REGISTER}/${MAIN.id}`;
const lifts = `${REGISTER}/${LIFTS.id}`;
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const card = async (name: string) => within(await screen.findByRole('region', { name }));

describe('the contract register', () => {
  it('shows_each_subcontract_under_its_contract_with_both_companies', async () => {
    await open(REGISTER, 'contractor');

    const rows = within(await screen.findByRole('table', { name: 'Contract register' }));
    await rows.findByText('CTR-001');
    const [, first, second] = rows.getAllByRole('row');
    expect(first).toHaveTextContent('CTR-001');
    expect(first).toHaveTextContent('Primary');
    expect(first).toHaveTextContent('Cedar Developments');
    expect(second).toHaveTextContent('Under CTR-001');
    expect(second).toHaveTextContent('Skyhollow Lifts');
    expect(screen.getByText('2 contracts')).toBeInTheDocument();
  });

  it('is_narrowed_by_the_search_and_offers_to_clear_it', async () => {
    await open(`${REGISTER}?q=nothing-like-this`, 'client');

    await userEvent.click(await screen.findByRole('button', { name: 'Clear filters' }));

    expect(await screen.findByText('2 contracts')).toBeInTheDocument();
  });

  it('says_that_there_is_nothing_yet', async () => {
    await open(REGISTER, 'consultant', { contracts: [] });

    expect(await screen.findByText('No contracts yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New contract' })).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('offers_a_retry_when_it_cannot_be_read', async () => {
    await open(REGISTER, 'client', {
      failOnce: { listContracts: [refusal(500, 'INTERNAL', 'listContracts')] },
    });
    expect(
      await screen.findByText('The contract register could not be loaded'),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('2 contracts')).toBeInTheDocument();
  });
});

describe('what each party sees of a contract', () => {
  it('shows_the_client_the_value_of_its_own_contract_and_lets_it_write', async () => {
    await open(main, 'client', { values: { [MAIN.id]: value } });

    expect(await (await card('Contract value')).findByText(/84,000,000\.00/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change the value' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit details' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a party' })).toBeInTheDocument();
  });

  it('shows_the_contractor_the_value_and_no_way_to_change_the_clients_contract', async () => {
    await open(main, 'contractor', { values: { [MAIN.id]: value } });

    expect(await (await card('Contract value')).findByText(/84,000,000\.00/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /value|Edit details|Add a party|Remove|date/i }),
    ).not.toBeInTheDocument();
  });

  it('shows_the_consultant_the_contract_with_nothing_about_money', async () => {
    const { sent } = await open(main, 'consultant', { values: { [MAIN.id]: value } });

    await heading('Main works');
    expect(await (await card('Parties')).findByText('Keystone')).toBeInTheDocument();
    expect(
      await (await card('Completion date')).findByText('No completion date is recorded yet.'),
    ).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/value|84,000,000|AED|hidden|not shown/i);
    expect(sent(getContractValueRoute)).toHaveLength(0);
    expect(
      screen.queryByRole('button', { name: /Edit details|Add a party|Remove|date/i }),
    ).not.toBeInTheDocument();
  });

  it('asks_for_no_value_of_a_contract_the_company_is_no_party_to', async () => {
    const { sent } = await open(lifts, 'client', { values: { [LIFTS.id]: value } });

    await heading('Passenger lifts');
    await (await card('Parties')).findByText('Skyhollow Lifts');
    expect(sent(getContractValueRoute)).toHaveLength(0);
    expect(document.body).not.toHaveTextContent(/Contract value|84,000,000/);
  });

  it('draws_nothing_where_the_server_refuses_the_value', async () => {
    const { sent } = await open(main, 'client', { values: {} });

    await (await card('Parties')).findByText('Keystone');
    await waitFor(() => {
      expect(sent(getContractValueRoute)).toHaveLength(1);
    });
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Contract value' })).not.toBeInTheDocument();
    });
    expect(document.body).not.toHaveTextContent(/not shown/i);
  });

  it('answers_not_found_for_a_contract_the_server_does_not_give', async () => {
    await open(`${REGISTER}/${id('99')}`, 'client');

    expect(await heading('Page not found')).toBeInTheDocument();
  });
});

describe('writing a contract', () => {
  it('creates_a_main_contract_with_its_value_as_the_client', async () => {
    const { sent } = await open(REGISTER, 'client');
    await userEvent.click(await screen.findByRole('button', { name: 'New contract' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New contract' }));
    expect(await dialog.findByText('Cedar Developments is the employer.')).toBeInTheDocument();

    await userEvent.click(dialog.getByRole('button', { name: 'Create contract' }));
    expect(dialog.getByText('This is needed.')).toBeInTheDocument();
    expect(sent(createContractRoute)).toHaveLength(0);

    // Only companies of the contractor class perform a main contract.
    const contractor = dialog.getByRole('combobox', { name: /^Contractor/ });
    expect(
      within(contractor)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Choose…', 'Ironbark']);
    await userEvent.selectOptions(contractor, 'Ironbark');
    await userEvent.type(dialog.getByRole('textbox', { name: 'Title' }), 'Enabling works');
    await userEvent.type(dialog.getByRole('textbox', { name: 'Contract sum' }), '1,250,000.50');
    await userEvent.click(dialog.getByRole('button', { name: 'Create contract' }));

    await waitFor(() => {
      expect(sent(createContractRoute)).toHaveLength(1);
    });
    expect(sent(createContractRoute)[0]?.body).toEqual({
      kind: 'main',
      title: 'Enabling works',
      parties: [
        { participantId: CLIENT.participantId, role: 'employer' },
        { participantId: BUILDER.participantId, role: 'contractor' },
      ],
      commercial: {
        currency: 'AED',
        contractSumMinor: 125_000_050,
        contractSumAedMinor: 125_000_050,
      },
    });
  });

  it('places_a_subcontract_under_a_contract_the_contractor_performs', async () => {
    const { sent } = await open(REGISTER, 'contractor');
    await userEvent.click(await screen.findByRole('button', { name: 'New contract' }));
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText('Ironbark is the employer.');

    await userEvent.selectOptions(
      dialog.getByRole('combobox', { name: /^Under contract/ }),
      'CTR-001 · Main works',
    );
    await userEvent.selectOptions(
      dialog.getByRole('combobox', { name: /^Subcontractor/ }),
      'Skyhollow Lifts',
    );
    await userEvent.click(dialog.getByRole('button', { name: 'Create contract' }));

    await waitFor(() => {
      expect(sent(createContractRoute)[0]?.body).toEqual({
        kind: 'subcontract',
        parentContractId: MAIN.id,
        parties: [
          { participantId: BUILDER.participantId, role: 'employer' },
          { participantId: LIFTER.participantId, role: 'contractor' },
        ],
      });
    });
  });

  it('sends_only_what_was_changed_on_the_version_it_started_from', async () => {
    const { sent } = await open(main, 'client');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit details' }));
    const dialog = within(await screen.findByRole('dialog'));
    const title = dialog.getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await userEvent.type(title, 'Main works, phase one');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(updateContractRoute)[0]).toMatchObject({
        body: { title: 'Main works, phase one' },
        ifMatch: 3,
      });
    });
    expect(sent(updateContractRoute)[0]?.body).toEqual({ title: 'Main works, phase one' });
  });

  it('says_that_the_contract_changed_meanwhile_and_does_not_send_again', async () => {
    await open(main, 'client', { refuseChanges: refusal(409, 'STALE_VERSION', 'updateContract') });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit details' }));
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.type(dialog.getByRole('textbox', { name: 'Title' }), ' II');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));

    expect(await dialog.findByText(/changed while you were working/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('gives_and_takes_a_role_without_offering_record_only_companies', async () => {
    const { sent } = await open(main, 'client');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a party' }));
    const dialog = within(await screen.findByRole('dialog'));
    const company = dialog.getByRole('combobox', { name: /^Company/ });
    await within(company).findByRole('option', { name: 'Keystone' });
    expect(
      within(company).queryByRole('option', { name: 'Skyhollow Lifts' }),
    ).not.toBeInTheDocument();
    await userEvent.selectOptions(company, 'Keystone');
    await userEvent.click(dialog.getByRole('button', { name: 'Add' }));
    await waitFor(() => {
      expect(sent(addContractPartyRoute)[0]?.body).toEqual({
        participantId: ENGINEER.participantId,
        role: 'engineer',
      });
    });
    expect(sent(listContractPartyChoicesRoute)).not.toHaveLength(0);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Remove Keystone as Engineer' }),
    );
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }),
    );
    await waitFor(() => {
      expect(sent(removeContractPartyRoute)[0]).toMatchObject({
        params: { participantId: ENGINEER.participantId, role: 'engineer' },
        ifMatch: 3,
      });
    });
  });

  it('records_the_value_that_was_never_entered', async () => {
    const { sent } = await open(main, 'client', { values: { [MAIN.id]: 'not-entered' } });
    await userEvent.click(await screen.findByRole('button', { name: 'Record the value' }));
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.type(dialog.getByRole('textbox', { name: 'Contract sum' }), 'a lot');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(dialog.getByText(/Enter an amount/)).toBeInTheDocument();

    await userEvent.clear(dialog.getByRole('textbox', { name: 'Contract sum' }));
    await userEvent.type(dialog.getByRole('textbox', { name: 'Contract sum' }), '5000');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(putContractValueRoute)[0]).toMatchObject({
        body: { currency: 'AED', contractSumMinor: 500_000, contractSumAedMinor: 500_000 },
      });
    });
    expect(sent(putContractValueRoute)[0]?.ifMatch).toBeUndefined();
  });

  it('shows_what_will_be_saved_and_sends_nothing_for_a_decimal_comma', async () => {
    const { sent } = await open(main, 'client', { values: { [MAIN.id]: 'not-entered' } });
    await userEvent.click(await screen.findByRole('button', { name: 'Record the value' }));
    const dialog = within(await screen.findByRole('dialog'));
    const sum = dialog.getByRole('textbox', { name: 'Contract sum' });

    await userEvent.type(sum, '1000,50');
    expect(dialog.queryByText(/Will be saved as/)).not.toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(dialog.getByText(/Enter an amount/)).toBeInTheDocument();
    expect(sent(putContractValueRoute)).toHaveLength(0);

    await userEvent.clear(sum);
    await userEvent.type(sum, '1,000');
    expect(sum).toHaveAccessibleDescription(/Will be saved as .*AED.*1,000\.00/);

    // Another currency: each of the two amounts says what it is read as.
    await userEvent.clear(dialog.getByRole('textbox', { name: 'Currency' }));
    await userEvent.type(dialog.getByRole('textbox', { name: 'Currency' }), 'KWD');
    await userEvent.type(
      dialog.getByRole('textbox', { name: 'The same amount in dirhams' }),
      '12,000',
    );
    expect(sum).toHaveAccessibleDescription(/KWD.*1,000\.000/);
    expect(
      dialog.getByRole('textbox', { name: 'The same amount in dirhams' }),
    ).toHaveAccessibleDescription(/AED.*12,000\.00/);
  });

  it('records_the_first_completion_date_with_its_reason', async () => {
    const { sent } = await open(main, 'client');
    await userEvent.click(await screen.findByRole('button', { name: 'Record the date' }));
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.type(dialog.getByLabelText(/^Completion date/), '2027-09-30');
    await userEvent.type(dialog.getByRole('textbox', { name: /^Reason/ }), 'As signed.');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(appendContractDateRoute)[0]).toMatchObject({
        body: { kind: 'initial', dateAfter: '2027-09-30', reason: 'As signed.' },
        ifMatch: 3,
      });
    });
  });
});

describe('in Arabic', () => {
  it('names_companies_in_arabic_where_they_have_an_arabic_name', async () => {
    await open(main, 'client', {}, 'ar');

    expect(await (await card('أطراف العقد')).findByText('أيرنبارك')).toBeInTheDocument();
    expect(screen.getByText('Keystone')).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
  });
});

describe('accessibility', () => {
  it.each([
    ['the register', REGISTER, 'en'],
    ['the register in Arabic', REGISTER, 'ar'],
    ['a contract', main, 'en'],
    ['a contract in Arabic', main, 'ar'],
  ] as const)('passes_on_%s', async (_label, path, language) => {
    await open(path, 'client', { values: { [MAIN.id]: value } }, language);
    await screen.findByText(path === main ? 'Keystone' : 'CTR-002');

    expect(await seriousViolations()).toEqual([]);
  });
});
