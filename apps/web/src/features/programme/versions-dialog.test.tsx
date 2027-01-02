import {
  compareProgrammeVersionRoute,
  type RouteContract,
  saveProgrammeVersionRoute,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { COMPARISON, fakeProgramme, VERSION, type FakeProgramme } from '../../test/fake-programme';
import { renderApp } from '../../test/render-app';

const PLANNER = ['schedule:view', 'schedule:edit'];

async function open(server: FakeProgramme = {}, permissions = PLANNER) {
  const fake = fakeProgramme(server);
  await renderApp({
    path: `/projects/${TEST_PROJECT.projectId}/programme`,
    permissions,
    apiClient: fake.client,
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Versions' }));
  const dialog = await screen.findByRole('dialog', { name: 'Versions' });
  const sent = (route: RouteContract) =>
    fake.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { dialog: within(dialog), sent };
}

describe('the versions of the programme', () => {
  it('saves_the_programme_under_a_name', async () => {
    const { dialog, sent } = await open();

    await userEvent.type(dialog.getByLabelText(/Name of the version/), ' Month 2 ');
    await userEvent.click(dialog.getByRole('button', { name: 'Save version' }));

    await waitFor(() => {
      expect(sent(saveProgrammeVersionRoute)[0]?.body).toEqual({ name: 'Month 2' });
    });
    await waitFor(() => {
      expect(dialog.getByLabelText(/Name of the version/)).toHaveValue('');
    });
  });

  it('closes_without_a_question_once_the_version_is_saved', async () => {
    const { dialog } = await open();

    await userEvent.type(dialog.getByLabelText(/Name of the version/), 'Month 2');
    await userEvent.click(dialog.getByRole('button', { name: 'Save version' }));
    await waitFor(() => {
      expect(dialog.getByLabelText(/Name of the version/)).toHaveValue('');
    });
    await userEvent.click(dialog.getByRole('button', { name: 'Close' }));

    expect(screen.queryByRole('dialog', { name: 'Versions' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Discard/)).not.toBeInTheDocument();
  });

  it('says_so_when_there_is_none_yet', async () => {
    const { dialog } = await open();

    expect(await dialog.findByText('No version is saved yet.')).toBeInTheDocument();
  });

  it('shows_what_moved_and_what_was_added_since_a_version_and_leaves_out_the_rest', async () => {
    const { dialog, sent } = await open({ versions: [VERSION] });

    await userEvent.click(
      await dialog.findByRole('button', { name: 'Compare with version 1, Tender programme' }),
    );

    const changes = await dialog.findByRole('list', { name: 'What has changed' });
    const rows = within(changes).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(/A20.*Finish 2 working days later/);
    expect(rows[1]).toHaveTextContent(/A30.*Added since/);
    expect(dialog.getByText('1 activity has not moved.')).toBeInTheDocument();
    expect(sent(compareProgrammeVersionRoute)[0]?.params).toMatchObject({
      versionId: VERSION.id,
    });
  });

  it('says_nothing_of_unmoved_activities_when_every_one_changed', async () => {
    const changed = COMPARISON.activities.filter((activity) => activity.movement !== 'same');
    const { dialog } = await open({
      versions: [VERSION],
      comparison: { ...COMPARISON, activities: changed },
    });

    await userEvent.click(await dialog.findByRole('button', { name: /Compare with version 1/ }));

    await dialog.findByRole('list', { name: 'What has changed' });
    expect(dialog.queryByText(/not moved/)).not.toBeInTheDocument();
  });

  it('gives_a_reader_the_versions_and_no_way_to_save_one', async () => {
    const { dialog } = await open({ versions: [VERSION] }, ['schedule:view']);

    expect(await dialog.findByText(/Tender programme/)).toBeInTheDocument();
    expect(dialog.queryByLabelText(/Name of the version/)).not.toBeInTheDocument();
  });

  it('keeps_the_typed_name_when_the_server_refuses', async () => {
    const { dialog } = await open({
      refuseChanges: refusal(422, 'PROGRAMME_VERSIONS_FULL', 'saveProgrammeVersion'),
    });

    await userEvent.type(dialog.getByLabelText(/Name of the version/), 'One more');
    await userEvent.click(dialog.getByRole('button', { name: 'Save version' }));

    expect(await dialog.findByText(/200 saved versions/)).toBeInTheDocument();
    expect(dialog.getByLabelText(/Name of the version/)).toHaveValue('One more');
  });
});
