import {
  acknowledgeTransmittalRoute,
  createDistributionListRoute,
  retireDistributionListRoute,
  type RouteContract,
  sendTransmittalFromListRoute,
  sendTransmittalRoute,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import {
  fakeTransmittals,
  type FakeTransmittals,
  LIST,
  transmittal,
} from '../../test/fake-transmittals';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/document-control/transmittals`;
const RECORD = `${REGISTER}/${transmittal().id}`;
const LISTS = `/projects/${TEST_PROJECT.projectId}/document-control/distribution-lists`;
const SENDER = ['transmittal:view', 'transmittal:create', 'transmittal:send'];

async function open(path: string, server: FakeTransmittals = {}, permissions = SENDER) {
  const fake = fakeTransmittals(server);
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

describe('the register of transmittals', () => {
  it('says_what_went_from_whom_to_whom', async () => {
    await open(REGISTER);

    const row = await screen.findByRole('row', { name: /TRN-MT1-0001/ });
    expect(row).toHaveTextContent('Gulf Build');
    expect(row).toHaveTextContent('Gulf Design');
    expect(row).toHaveTextContent('For approval');
    expect(row).toHaveTextContent('Not yet acknowledged');
  });

  it('offers_no_sending_to_a_person_who_only_reads', async () => {
    await open(REGISTER, {}, ['transmittal:view']);

    await screen.findByRole('row', { name: /TRN-MT1-0001/ });
    expect(screen.queryByRole('button', { name: 'Send files' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Distribution lists' })).not.toBeInTheDocument();
  });

  it('sends_files_to_named_companies', async () => {
    const { sent } = await open(REGISTER);
    await userEvent.click(await screen.findByRole('button', { name: 'Send files' }));
    const dialog = screen.getByRole('dialog', { name: 'Send files' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(sent(sendTransmittalRoute)).toEqual([]);
    expect(within(dialog).getByText('Choose at least one file.')).toBeInTheDocument();

    await userEvent.selectOptions(await within(dialog).findByLabelText('Gulf Design'), 'To');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Issued/), 'For approval');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /SUB-MT1-0004/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      expect(sent(sendTransmittalRoute)).toHaveLength(1);
    });
    expect(sent(sendTransmittalRoute)[0]?.body).toMatchObject({
      purpose: 'for_approval',
      recipients: [{ kind: 'to' }],
      items: [{}],
    });
  });

  // Apart from the test above: both journeys in one came too close to the time limit.
  it('sends_files_to_a_distribution_list', async () => {
    const { sent } = await open(REGISTER);
    await userEvent.click(await screen.findByRole('button', { name: 'Send files' }));
    const dialog = screen.getByRole('dialog', { name: 'Send files' });
    await within(dialog).findByRole('option', { name: LIST.name });
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Distribution list/), LIST.name);
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: /SUB-MT1-0004/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      expect(sent(sendTransmittalFromListRoute)).toHaveLength(1);
    });
    expect(sent(sendTransmittalFromListRoute)[0]?.body).toMatchObject({
      distributionListId: LIST.id,
    });
  });
});

describe('one transmittal', () => {
  it('shows_the_files_as_uploaded_and_the_receipts', async () => {
    await open(RECORD);

    expect(await screen.findByText('slab.pdf')).toBeInTheDocument();
    expect(screen.getByText(/as uploaded/)).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Gulf Design/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Transmittal sheet' })).not.toBeInTheDocument();
  });

  it('offers_no_save_for_a_file_that_is_not_available', async () => {
    await open(RECORD, {
      records: [
        transmittal({
          items: [{ attachmentId: 'gone', fileName: null, revisionRef: '1', fileSha256: 'a' }],
        }),
      ],
    });

    expect(await screen.findByText('Revision 1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Download/ })).not.toBeInTheDocument();
  });

  it('is_acknowledged_by_its_recipient', async () => {
    const { sent } = await open(RECORD, {
      records: [transmittal({ canAcknowledge: true })],
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Acknowledge' }));

    await waitFor(() => {
      expect(sent(acknowledgeTransmittalRoute)).toHaveLength(1);
    });
  });
});

describe('the distribution lists', () => {
  it('makes_a_list_and_stops_using_one', async () => {
    const { sent } = await open(LISTS);
    await userEvent.click(await screen.findByRole('button', { name: 'New list' }));
    const dialog = screen.getByRole('dialog', { name: 'New list' });
    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'Fire');
    await userEvent.selectOptions(await within(dialog).findByLabelText('Cool Air'), 'Copy');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent(createDistributionListRoute)[0]?.body).toMatchObject({
        name: 'Fire',
        members: [{ kind: 'cc' }],
      });
    });

    await userEvent.click(screen.getByRole('button', { name: `Stop using ${LIST.name}` }));
    const confirm = screen.getByRole('dialog', { name: 'Stop using this list?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Stop using' }));
    await waitFor(() => {
      expect(sent(retireDistributionListRoute)[0]?.ifMatch).toBe(LIST.rowVersion);
    });
  });
});
