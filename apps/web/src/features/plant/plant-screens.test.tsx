import {
  createPlantAssetRoute,
  createPlantCertificateRoute,
  movePlantAssetRoute,
  rejectPlantCertificateRoute,
  verifyPlantCertificateRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import {
  COMPANY,
  fakePlant,
  plantAsset,
  plantCertificate,
  TOWER,
  type FakePlant,
} from '../../test/fake-plant-api';
import { id } from '../../test/fake-contracts';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/plant`;
const CRANE = plantAsset({ actions: ['edit', 'demobilise', 'add_certificate'] });
const LIFT = plantAsset({
  id: id('e2'),
  ref: 'EQP-TWR-0002',
  category: 'hoist',
  makeModel: 'Alimak 650',
  serialNo: 'H-9',
  certification: 'certified',
  certificateValidTo: '2027-06-30',
  status: 'in_service',
  location: TOWER,
  actions: ['move'],
});
const record = `${REGISTER}/${CRANE.id}`;

async function open(path: string, server: FakePlant = {}, language: 'en' | 'ar' = 'en') {
  const plant = fakePlant({ assets: [CRANE, LIFT], mayCreate: true, ...server });
  const app = await renderApp({
    path,
    language,
    permissions: ['plant:view', 'plant:create'],
    projects: [{ ...TEST_PROJECT, organisationId: COMPANY.organisationId }],
    apiClient: plant.client,
  });
  const sent = (route: RouteContract) =>
    plant.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name });
const dialog = async (name: string) => within(await screen.findByRole('dialog', { name }));

describe('the plant register', () => {
  it('shows_each_machine_with_its_certification_in_words', async () => {
    await open(REGISTER);

    const table = within(await screen.findByRole('table', { name: 'Plant register' }));
    await table.findByText('EQP-TWR-0001');
    const [, crane, hoist] = table.getAllByRole('row');
    expect(crane).toHaveTextContent('Liebherr 280');
    expect(crane).toHaveTextContent('No certificate');
    expect(hoist).toHaveTextContent('Certified');
    expect(hoist).toHaveTextContent('Tower');
    expect(screen.getByText('2 machines')).toBeInTheDocument();
  });

  it('is_narrowed_to_the_machines_that_are_not_ready', async () => {
    await open(REGISTER);

    await userEvent.click(await screen.findByRole('button', { name: 'Not ready 1' }));

    expect(await screen.findByText('1 machine')).toBeInTheDocument();
    expect(screen.queryByText('EQP-TWR-0002')).not.toBeInTheDocument();
  });

  it('registers_a_machine_once_every_needed_field_is_filled', async () => {
    const { sent } = await open(REGISTER);

    await userEvent.click(await screen.findByRole('button', { name: 'Register a machine' }));
    const form = await dialog('Register a machine');
    await userEvent.click(form.getByRole('button', { name: 'Register' }));
    expect(sent(createPlantAssetRoute)).toHaveLength(0);
    await userEvent.selectOptions(form.getByLabelText(/^Kind/), 'tower_crane');
    await userEvent.type(form.getByLabelText(/^Make and model/), 'Potain 5');
    await userEvent.type(form.getByLabelText(/^Serial number/), 'SN-5');
    await userEvent.click(form.getByRole('button', { name: 'Register' }));

    await waitFor(() => {
      expect(sent(createPlantAssetRoute)[0]?.body).toMatchObject({
        category: 'tower_crane',
        ownership: 'owned',
        makeModel: 'Potain 5',
        serialNo: 'SN-5',
        userOrgId: COMPANY.organisationId,
        ownerOrgId: COMPANY.organisationId,
      });
    });
  });

  it('says_that_there_is_nothing_yet_and_offers_no_action_to_a_reader', async () => {
    await open(REGISTER, { assets: [], mayCreate: false });

    expect(await screen.findByText('No machines yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Register a machine' })).not.toBeInTheDocument();
  });

  it('offers_a_retry_when_it_cannot_be_read', async () => {
    await open(REGISTER, {
      failOnce: { listPlantAssets: [refusal(500, 'INTERNAL', 'listPlantAssets')] },
    });
    expect(await screen.findByText('The plant register could not be loaded')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('2 machines')).toBeInTheDocument();
  });

  it('is_not_found_for_somebody_who_may_not_open_the_register', async () => {
    await open(REGISTER, {
      failOnce: { listPlantAssets: [refusal(403, 'FORBIDDEN', 'listPlantAssets')] },
    });

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('reads_in_arabic_without_serious_faults', async () => {
    await open(REGISTER, {}, 'ar');

    expect(await screen.findByRole('table', { name: 'سجل المعدات' })).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('a machine', () => {
  it('offers_only_what_the_server_lists', async () => {
    await open(record);

    await heading('Liebherr 280');
    expect(screen.getByRole('button', { name: 'Add a certificate' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit details' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move it' })).not.toBeInTheDocument();
    expect(screen.getByText(/No certificate is recorded/)).toBeInTheDocument();
  });

  it('records_a_certificate_with_the_serial_number_of_the_machine_filled_in', async () => {
    const { sent } = await open(record);

    await userEvent.click(await screen.findByRole('button', { name: 'Add a certificate' }));
    const form = await dialog('Add a certificate');
    expect(form.getByLabelText(/^Serial number on the certificate/)).toHaveValue('TC-1');
    await userEvent.type(form.getByLabelText(/^Issued by/), 'Gulf Inspection Bureau');
    await userEvent.type(form.getByLabelText(/^Certificate number/), 'GIB-1');
    await userEvent.type(form.getByLabelText(/^Valid from/), '2027-01-01');
    await userEvent.type(form.getByLabelText(/^Valid to/), '2027-12-31');
    await userEvent.click(form.getByRole('button', { name: 'Record' }));

    await waitFor(() => {
      expect(sent(createPlantCertificateRoute)[0]?.body).toMatchObject({
        certificateType: 'third_party_examination',
        certificateNo: 'GIB-1',
        serialNoOnCertificate: 'TC-1',
        validTo: '2027-12-31',
      });
    });
  });

  it('confirms_or_refuses_a_certificate_on_the_version_seen', async () => {
    const certificate = { ...plantCertificate, mayDecide: true };
    const { sent } = await open(record, {
      assets: [plantAsset({ certification: 'unverified', certificates: [certificate] })],
      files: [
        { id: 'seen', filename: 'certificate.pdf', status: 'clean' },
        { id: 'coming', filename: 'later.pdf', status: 'quarantined' },
      ],
    });

    await screen.findByText('certificate.pdf');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm GIB-77' }));
    // The confirmation names the files on the screen, and no file still being checked.
    await waitFor(() => {
      expect(sent(verifyPlantCertificateRoute)[0]).toMatchObject({
        body: { attachmentIds: ['seen'] },
        ifMatch: 1,
      });
    });
    await userEvent.click(screen.getByRole('button', { name: 'Refuse GIB-77' }));
    const form = await dialog('Refuse the certificate');
    await userEvent.type(form.getByLabelText(/^Reason/), 'Another crane');
    await userEvent.click(form.getByRole('button', { name: 'Refuse' }));

    await waitFor(() => {
      expect(sent(rejectPlantCertificateRoute)[0]?.body).toEqual({ reason: 'Another crane' });
    });
  });

  it('says_why_a_change_was_refused', async () => {
    await open(record, {
      refuseChanges: refusal(422, 'PLANT_CERTIFICATE_FILE_REQUIRED', 'verifyPlantCertificate'),
      assets: [plantAsset({ certificates: [{ ...plantCertificate, mayDecide: true }] })],
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Confirm GIB-77' }));

    expect(await screen.findByText(/Attach the certificate and wait/)).toBeInTheDocument();
  });

  it('moves_a_machine_to_a_place_and_keeps_its_history', async () => {
    const moved = plantAsset({
      ...LIFT,
      moves: [{ movedAt: '2027-01-01T08:00:00.000Z', from: null, to: TOWER }],
    });
    const { sent } = await open(`${REGISTER}/${moved.id}`, { assets: [moved] });

    await heading('Alimak 650');
    expect(screen.getByRole('region', { name: 'Where it has been' })).toHaveTextContent('Tower');
    await userEvent.click(screen.getByRole('button', { name: 'Move it' }));
    const form = await dialog('Move the machine');
    await userEvent.selectOptions(form.getByLabelText(/^Place/), TOWER.id);
    await userEvent.click(form.getByRole('button', { name: 'Move' }));

    await waitFor(() => {
      expect(sent(movePlantAssetRoute)[0]).toMatchObject({
        ifMatch: 3,
        body: { locationId: TOWER.id },
      });
    });
  });

  it('is_not_found_when_the_server_hides_it', async () => {
    await open(`${REGISTER}/${id('ee')}`);

    expect(await heading(/not found/i)).toBeInTheDocument();
  });
});
