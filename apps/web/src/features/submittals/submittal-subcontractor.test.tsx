import {
  createSubmittalRoute,
  updateSubmittalRoute,
  type RouteContract,
  type SubmittalSubcontractor,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-api';
import { fakeSubmittals, submittal, type FakeSubmittals } from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/document-control/submittals`;
const RECORD = `${REGISTER}/${submittal().id}`;

const LIFTS = '0190c7a1-0000-7000-8000-00000000d001';
const NAME = 'Skyline Lifts LLC';
const subcontractors: readonly SubmittalSubcontractor[] = [{ organisationId: LIFTS, name: NAME }];
const named = { subcontractorOrganisationId: LIFTS, subcontractorOrganisationName: NAME };

async function open(server: FakeSubmittals, path: string) {
  const submittals = fakeSubmittals(server);
  await renderApp({
    path,
    permissions: ['submittal:view', 'submittal:create'],
    projects: [TEST_PROJECT],
    apiClient: submittals.client,
  });
  return (route: RouteContract) =>
    submittals.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
}

const draft = (changes = {}) =>
  submittal({ state: 'draft', ref: null, reviewSteps: [], actions: ['edit'], ...changes });

const openNew = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'New submittal' }));
  return screen.getByRole('dialog');
};

describe('the subcontractor of a submittal', () => {
  it('is chosen on a new submittal from those the company appointed', async () => {
    const sent = await open({ records: [], subcontractors }, `${REGISTER}?view=all`);
    const dialog = await openNew();
    const picker = await within(dialog).findByLabelText('Subcontractor');
    await within(picker).findByRole('option', { name: NAME });
    await userEvent.type(within(dialog).getByLabelText('Title in English'), 'Lift');
    await userEvent.selectOptions(picker, NAME);
    expect(await seriousViolations()).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(createSubmittalRoute)[0]?.body).toMatchObject({
        subcontractorOrganisationId: LIFTS,
      });
    });
  });

  it('is not asked of a company that appointed none', async () => {
    await open({ records: [] }, `${REGISTER}?view=all`);
    const dialog = await openNew();
    await waitFor(() => {
      expect(within(dialog).queryByLabelText('Subcontractor')).not.toBeInTheDocument();
    });
  });

  it('is shown on the record and can be taken off a draft', async () => {
    const sent = await open({ records: [draft(named)], subcontractors }, RECORD);
    expect(await screen.findByText(NAME)).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    const picker = await within(dialog).findByLabelText('Subcontractor');
    expect(picker).toHaveValue(LIFTS);
    await userEvent.selectOptions(picker, 'No subcontractor');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(updateSubmittalRoute)[0]?.body).toEqual({ subcontractorOrganisationId: null });
    });
  });

  it('keeps one that is no longer offered, by name', async () => {
    await open({ records: [draft(named)] }, RECORD);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    const picker = await within(dialog).findByLabelText('Subcontractor');

    expect(picker).toHaveValue(LIFTS);
    expect(await within(picker).findByRole('option', { name: NAME })).toBeInTheDocument();
  });

  it('has no row on a record that is not told it', async () => {
    await open({ records: [submittal()] }, RECORD);
    expect(await screen.findByText('Gulf Build')).toBeVisible();
    expect(screen.queryByText('Subcontractor')).not.toBeInTheDocument();
  });
});
