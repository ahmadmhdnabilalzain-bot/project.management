import {
  acknowledgeCorrespondenceRoute,
  createCorrespondenceRoute,
  listCorrespondenceRoute,
  removeCorrespondenceFileRoute,
  type RouteContract,
  stateCorrespondenceEffectRoute,
  voidCorrespondenceRoute,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import {
  CONSULTANT,
  CONTRACTOR,
  correspondence,
  fakeCorrespondence,
  type FakeCorrespondence,
} from '../../test/fake-correspondence';
import { attachment } from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';

vi.mock('../document-control/sheet-viewer', () => ({ SheetViewer: () => null }));

const LOG = `/projects/${TEST_PROJECT.projectId}/document-control/correspondence`;
const RECORD = `${LOG}/${correspondence().id}`;
const WRITER = ['correspondence:view', 'correspondence:create'];

async function open(path: string, server: FakeCorrespondence = {}, permissions = WRITER) {
  const fake = fakeCorrespondence(server);
  const app = await renderApp({ path, permissions, apiClient: fake.client });
  const sent = (route: RouteContract) =>
    fake.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the log of correspondence', () => {
  it('opens_on_what_waits_for_the_company', async () => {
    const { sent } = await open(LOG);

    expect(await screen.findByText('Nothing is waiting for your company')).toBeInTheDocument();
    expect(sent(listCorrespondenceRoute).at(-1)?.query).toMatchObject({
      'filter[waitingOn]': 'me',
    });
  });

  it('opens_on_everything_for_a_company_that_only_reads', async () => {
    await open(LOG, {}, ['correspondence:view']);

    const table = await screen.findByRole('table', { name: 'Correspondence' });
    expect(await within(table).findByRole('row', { name: /EI-MT1-0001/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New record' })).not.toBeInTheDocument();
  });

  it('says_who_wrote_to_whom_and_what_is_late', async () => {
    await open(`${LOG}?view=all`, {
      records: [correspondence({ acknowledgeBy: '2026-01-01', acknowledgementLate: true })],
    });

    const row = await screen.findByRole('row', { name: /EI-MT1-0001/ });
    expect(row).toHaveTextContent('Raise the lift lobby ceiling');
    expect(row).toHaveTextContent(CONSULTANT.name);
    expect(row).toHaveTextContent(CONTRACTOR.name);
    expect(row).toHaveTextContent(/Confirm receipt by/);
    expect(row).toHaveTextContent(/Late/);
  });

  it('narrows_the_whole_log_by_kind_state_and_effect', async () => {
    const { sent } = await open(`${LOG}?view=all`);

    await userEvent.selectOptions(await screen.findByLabelText('Kind'), 'Letter');
    await userEvent.selectOptions(screen.getByLabelText('State'), 'Sent');
    await userEvent.selectOptions(screen.getByLabelText('Effect on time and cost'), 'Affects time');

    await waitFor(() => {
      expect(sent(listCorrespondenceRoute).at(-1)?.query).toMatchObject({
        'filter[kind]': 'letter',
        'filter[state]': 'sent',
        'filter[effect]': 'time',
      });
    });
  });

  it('writes_an_instruction_only_to_a_contractor_and_for_a_trade', async () => {
    const { sent } = await open(LOG);
    await userEvent.click(await screen.findByRole('button', { name: 'New record' }));
    const dialog = screen.getByRole('dialog', { name: 'New record' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(sent(createCorrespondenceRoute)).toEqual([]);

    await within(dialog).findByRole('option', { name: 'Marina Estates' });
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Kind/), "Engineer's instruction");
    const to = within(dialog).getByLabelText(/^To/);
    expect(within(to).queryByRole('option', { name: 'Marina Estates' })).not.toBeInTheDocument();
    await userEvent.selectOptions(to, CONTRACTOR.name);
    await userEvent.type(within(dialog).getByLabelText(/^Subject/), 'Seal the sleeves');
    await userEvent.type(within(dialog).getByLabelText(/^Text/), 'Seal all floor sleeves.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(sent(createCorrespondenceRoute)).toEqual([]);

    await userEvent.selectOptions(within(dialog).getByLabelText(/^Discipline/), 'Structure');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Marina Estates' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(createCorrespondenceRoute)).toHaveLength(1);
    });
    expect(sent(createCorrespondenceRoute)[0]?.body).toMatchObject({
      kind: 'engineer_instruction',
      toOrganisationId: CONTRACTOR.organisationId,
      copyToOrganisationIds: ['0190c7a1-0000-7000-8000-00000000000d'],
      disciplineCode: 'STR',
      subject: 'Seal the sleeves',
      lang: 'en',
      contractualNotice: false,
      noticeClause: null,
    });
  });
});

describe('one record', () => {
  it('shows_its_text_who_it_is_between_and_by_when', async () => {
    await open(RECORD);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Raise the lift lobby ceiling' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Raise the ceiling to 2\.70 m/)).toBeInTheDocument();
    expect(screen.getByText(/Confirm receipt by/)).toBeInTheDocument();
    expect(screen.queryByText('Effect on time and cost')).not.toBeInTheDocument();
  });

  it('offers_only_what_the_server_lists', async () => {
    await open(RECORD, { records: [correspondence({ actions: ['acknowledge'] })] });

    expect(await screen.findByRole('button', { name: 'Confirm receipt' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Withdraw' })).not.toBeInTheDocument();
  });

  it('confirms_receipt_of_the_version_the_person_saw', async () => {
    const { sent } = await open(RECORD, {
      records: [correspondence({ actions: ['acknowledge'] })],
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Confirm receipt' }));
    const dialog = screen.getByRole('dialog', { name: 'Confirm receipt' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(sent(acknowledgeCorrespondenceRoute)).toHaveLength(1);
    });
    expect(sent(acknowledgeCorrespondenceRoute)[0]).toMatchObject({ ifMatch: 2 });
  });

  it('states_the_effect_as_yes_or_no', async () => {
    const { sent } = await open(RECORD, {
      records: [correspondence({ state: 'acknowledged', actions: ['stateEffect'] })],
    });

    await userEvent.click(await screen.findByRole('button', { name: 'State effect' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'It affects time' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(stateCorrespondenceEffectRoute)).toHaveLength(1);
    });
    expect(sent(stateCorrespondenceEffectRoute)[0]?.body).toEqual({
      timeEffect: true,
      costEffect: false,
    });
  });

  it('asks_a_reason_before_withdrawing', async () => {
    const { sent } = await open(RECORD, { records: [correspondence({ actions: ['void'] })] });

    await userEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    const dialog = screen.getByRole('dialog', { name: 'Withdraw the record' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Withdraw' }));
    expect(sent(voidCorrespondenceRoute)).toEqual([]);

    await userEvent.type(within(dialog).getByLabelText(/^Why/), 'Issued in error.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Withdraw' }));

    await waitFor(() => {
      expect(sent(voidCorrespondenceRoute)).toHaveLength(1);
    });
    expect(sent(voidCorrespondenceRoute)[0]?.body).toEqual({ reason: 'Issued in error.' });
  });

  it('answers_in_a_new_record_to_the_writer_that_cites_it', async () => {
    const { sent } = await open(RECORD, { records: [correspondence({ actions: ['reply'] })] });

    await userEvent.click(await screen.findByRole('button', { name: 'Answer' }));
    const dialog = screen.getByRole('dialog', { name: 'Answer' });
    await userEvent.type(within(dialog).getByLabelText(/^Text/), 'Noted, we will proceed.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(createCorrespondenceRoute)).toHaveLength(1);
    });
    expect(sent(createCorrespondenceRoute)[0]?.body).toMatchObject({
      kind: 'letter',
      toOrganisationId: CONSULTANT.organisationId,
      repliesToId: correspondence().id,
      yourReference: 'EI-MT1-0001',
      subject: 'Raise the lift lobby ceiling',
    });
  });

  it('takes_a_file_off_a_draft', async () => {
    const draft = correspondence({ state: 'draft', reference: null, actions: ['edit', 'send'] });
    const { sent } = await open(RECORD, {
      records: [draft],
      files: [attachment({ filename: 'sketch.pdf' })],
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Remove sketch.pdf' }));

    await waitFor(() => {
      expect(sent(removeCorrespondenceFileRoute)).toHaveLength(1);
    });
  });

  it('says_why_it_could_not_be_sent', async () => {
    const draft = correspondence({ state: 'draft', reference: null, actions: ['send'] });
    await open(RECORD, { records: [draft], refuseChanges: new Error('offline') });

    await userEvent.click(await screen.findByRole('button', { name: 'Send' }));
    const dialog = screen.getByRole('dialog', { name: 'Send the record' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));

    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
  });
});
