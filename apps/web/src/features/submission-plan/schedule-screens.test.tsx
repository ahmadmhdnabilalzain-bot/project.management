import {
  createSubmissionPlanItemRoute,
  importSubmissionPlanRoute,
  type RouteContract,
  saveSubmissionPlanItemRoute,
  withdrawSubmissionPlanItemRoute,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { fakeSubmissionPlan, planItem, type FakePlan } from '../../test/fake-submission-plan';
import { submittal } from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';

const PAGE = `/projects/${TEST_PROJECT.projectId}/document-control/submission-plan`;
const PLANNER = ['submission_plan:view', 'submission_plan:edit'];

async function open(server: FakePlan = {}, permissions = PLANNER) {
  const plan = fakeSubmissionPlan(server);
  const app = await renderApp({ path: PAGE, permissions, apiClient: plan.client });
  const sent = (route: RouteContract) =>
    plan.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

const row = () => screen.findByRole('row', { name: /Fire alarm detectors/ });
const press = async (name: string, within_: HTMLElement = document.body) => {
  await userEvent.click(within(within_).getByRole('button', { name }));
};

describe('the submission schedule', () => {
  it('says_what_is_due_by_when_and_how_it_stands', async () => {
    await open();

    const found = await row();
    expect(found).toHaveTextContent('North Build');
    expect(found).toHaveTextContent('FA-1');
    expect(found).toHaveTextContent('Planned after this date');
    expect(found).toHaveTextContent('Late');
  });

  it('offers_no_change_to_a_reader', async () => {
    await open({ mayAdd: false, rows: [planItem({ mayEdit: false })] }, ['submission_plan:view']);

    await row();
    expect(screen.queryByRole('button', { name: 'Add to the schedule' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Import from CSV' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
  });

  it('offers_no_change_to_a_row_that_was_withdrawn', async () => {
    await open({ rows: [planItem({ status: 'withdrawn', progress: null, mayEdit: false })] });

    expect(await row()).toHaveTextContent('Withdrawn');
    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
  });

  it('says_which_rows_one_submittal_covers', async () => {
    const shared = { submittalId: submittal().id };
    await open({
      rows: [
        planItem(shared),
        planItem({ ...shared, id: 'b', titleEn: 'Call points' }),
        planItem({ ...shared, id: 'c', titleEn: 'Old sounders', status: 'withdrawn' }),
        planItem({ id: 'd', titleEn: 'Cables' }),
      ],
    });

    const first = await screen.findByRole('row', { name: /^Fire alarm detectors/ });
    expect(first).toHaveTextContent('Also covers Call points');
    expect(first).not.toHaveTextContent('Old sounders');
    expect(screen.getByRole('row', { name: /^Call points/ })).toHaveTextContent(
      'Also covers Fire alarm detectors',
    );
    expect(screen.getByRole('row', { name: /Cables/ })).not.toHaveTextContent('Also covers');
  });

  it('keeps_a_subcontractor_who_left_the_project_chosen', async () => {
    const left = { subcontractorOrgId: 'gone', subcontractorName: 'Leaving Works' };
    const { sent } = await open({ rows: [planItem(left)] });
    await press('Change', await row());
    const dialog = screen.getByRole('dialog', { name: 'Change' });
    await within(dialog).findByRole('option', { name: 'Cool Air Works' });

    expect(within(dialog).getByLabelText(/^Subcontractor/)).toHaveValue('gone');
    await press('Save', dialog);
    await waitFor(() => {
      expect(sent(saveSubmissionPlanItemRoute)[0]?.body).toMatchObject({
        subcontractorOrgId: 'gone',
      });
    });
  });

  it('says_when_nothing_is_planned', async () => {
    await open({ rows: [] });

    expect(await screen.findByText('Nothing is planned yet')).toBeInTheDocument();
  });

  it('adds_a_row_and_sends_nothing_while_a_field_is_missing_or_wrong', async () => {
    const { sent } = await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Add to the schedule' }));
    const dialog = screen.getByRole('dialog', { name: 'Add to the schedule' });
    const field = (name: RegExp) => within(dialog).getByLabelText(name);

    await userEvent.type(field(/^Days for one review/), '0');
    await press('Save', dialog);
    expect(sent(createSubmissionPlanItemRoute)).toEqual([]);
    expect(dialog).toHaveTextContent('Enter a whole number from 1 to 90.');

    await userEvent.clear(field(/^Days for one review/));
    await userEvent.selectOptions(field(/^Kind/), 'Material');
    await userEvent.type(field(/^Title in English/), 'Sounders');
    await userEvent.type(field(/^Title in Arabic/), 'صفارات');
    await userEvent.type(field(/^Planned submission date/), '2027-04-01');
    await within(dialog).findByRole('option', { name: 'Cool Air Works' });
    await userEvent.selectOptions(field(/^Subcontractor/), 'Cool Air Works');
    await press('Save', dialog);

    await waitFor(() => {
      expect(sent(createSubmissionPlanItemRoute)).toHaveLength(1);
    });
    const body = sent(createSubmissionPlanItemRoute)[0]?.body;
    expect(body).toMatchObject({
      kind: 'mas',
      titleEn: 'Sounders',
      plannedSubmitDate: '2027-04-01',
      systemId: null,
      leadTimeDays: 0,
    });
    // Left empty, so the server applies the days of the kind.
    expect(body).not.toHaveProperty('reviewDays');
    expect(body).not.toHaveProperty('submittalId');
  });

  it('links_the_submittal_that_carries_a_row_out_on_the_version_read', async () => {
    const { sent } = await open();
    await press('Change', await row());
    const dialog = screen.getByRole('dialog', { name: 'Change' });

    const linked = await within(dialog).findByRole('option', {
      name: 'MT-MAS-AR-014 · Detectors, type A',
    });
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Submittal that/), linked);
    await press('Save', dialog);

    await waitFor(() => {
      expect(sent(saveSubmissionPlanItemRoute)).toHaveLength(1);
    });
    expect(sent(saveSubmissionPlanItemRoute)[0]).toMatchObject({
      ifMatch: 3,
      body: { submittalId: submittal().id, titleEn: 'Fire alarm detectors', reviewDays: 14 },
    });
  });

  it('withdraws_a_row_only_after_it_is_confirmed', async () => {
    const { sent } = await open();
    await press('Withdraw', await row());
    const dialog = screen.getByRole('dialog', { name: 'Withdraw' });
    expect(sent(withdrawSubmissionPlanItemRoute)).toEqual([]);

    await press('Withdraw', dialog);

    await waitFor(() => {
      expect(sent(withdrawSubmissionPlanItemRoute)).toHaveLength(1);
    });
  });

  it('says_why_a_change_was_refused', async () => {
    await open({ refuseChanges: refusal(409, 'CONFLICT', 'withdrawSubmissionPlanItem') });
    await press('Withdraw', await row());
    const dialog = screen.getByRole('dialog', { name: 'Withdraw' });

    await press('Withdraw', dialog);

    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
  });

  it('loads_a_file_and_says_what_was_added', async () => {
    const { sent } = await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Import from CSV' }));
    const dialog = screen.getByRole('dialog', { name: 'Import from CSV' });

    await press('Import', dialog);
    expect(dialog).toHaveTextContent('Choose a file.');

    const file = new File(['kind,title_en\nmas,A'], 'plan.csv', { type: 'text/csv' });
    await userEvent.upload(within(dialog).getByLabelText('CSV file'), file);
    await press('Import', dialog);

    expect(await within(dialog).findByText('2 rows added.')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('notes');
    expect(sent(importSubmissionPlanRoute)[0]?.body).toEqual({ csv: 'kind,title_en\nmas,A' });
  });
});
