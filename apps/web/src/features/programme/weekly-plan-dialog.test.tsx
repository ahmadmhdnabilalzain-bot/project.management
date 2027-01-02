import {
  commitActivityRoute,
  getWeeklyPlanRoute,
  recordCommitmentResultRoute,
  removeCommitmentRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import {
  fakeProgramme,
  programme,
  WEEKLY_PLAN,
  type FakeProgramme,
} from '../../test/fake-programme';
import { renderApp } from '../../test/render-app';

const READER = ['schedule:view', 'look_ahead:view'];
const EDITOR = [...READER, 'look_ahead:edit'];

async function open(server: FakeProgramme = {}, permissions = EDITOR) {
  const fake = fakeProgramme(server);
  await renderApp({
    path: `/projects/${TEST_PROJECT.projectId}/programme`,
    permissions,
    apiClient: fake.client,
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Weekly plan' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Weekly plan' }));
  await dialog.findByRole('heading', { name: /Week of/ });
  const sent = (route: RouteContract) =>
    fake.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { dialog, sent };
}

function item(dialog: Awaited<ReturnType<typeof open>>['dialog'], code: string) {
  const row = dialog.getByText(code, { selector: 'span' }).closest('li');
  if (row === null) throw new Error(`No commitment ${code}.`);
  return within(row);
}

const firstActivity = () => programme().activities.find((a) => a.status !== 'done');

async function choose(dialog: Awaited<ReturnType<typeof open>>['dialog']) {
  await userEvent.selectOptions(dialog.getByLabelText(/^Activity/), firstActivity()?.id ?? '');
  await userEvent.selectOptions(dialog.getByLabelText(/^Company/), 'Builder LLC');
  await userEvent.click(dialog.getByRole('button', { name: 'Commit' }));
}

describe('the weekly plan of the programme', () => {
  it('shows_the_score_and_why_work_was_not_done', async () => {
    const { dialog } = await open({}, READER);

    expect(dialog.getByText('1 of 3 done: 33%')).toBeVisible();
    expect(dialog.getByText('Builder LLC: 1 of 3 done: 33%')).toBeVisible();
    expect(item(dialog, 'A20').getByText('Not done')).toBeVisible();
    expect(item(dialog, 'A20').getByText('No steel')).toBeVisible();
    expect(item(dialog, 'A30').getByText('Not answered')).toBeVisible();
    expect(dialog.queryByRole('button', { name: /Mark|Remove|Commit/ })).not.toBeInTheDocument();
  });

  it('asks_for_the_week_before_and_after', async () => {
    const { dialog, sent } = await open();

    await userEvent.click(dialog.getByRole('button', { name: 'Previous week' }));
    await dialog.findByRole('heading', { name: /Week of/ });
    await userEvent.click(dialog.getByRole('button', { name: 'Next week' }));

    await waitFor(() => {
      expect(sent(getWeeklyPlanRoute).map((call) => call?.query)).toEqual([
        {},
        { week: '2027-01-04' },
        { week: '2027-01-18' },
      ]);
    });
  });

  it('records_done_and_asks_why_when_not_done', async () => {
    const { dialog, sent } = await open();
    const row = item(dialog, 'A30');

    await userEvent.click(row.getByRole('button', { name: /^Mark A30 done/ }));
    await userEvent.click(row.getByRole('button', { name: /^Mark A30 not done/ }));
    await userEvent.type(row.getByLabelText(/Why it was not done/), ' Rain ');
    await userEvent.click(row.getByRole('button', { name: 'Record' }));

    expect(sent(recordCommitmentResultRoute).map((call) => call?.body)).toEqual([
      { isDone: true },
      { isDone: false, reason: 'Rain' },
    ]);
  });

  it('offers_removal_only_for_what_nobody_answered', async () => {
    const { dialog, sent } = await open();

    expect(item(dialog, 'A10').queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument();
    await userEvent.click(item(dialog, 'A30').getByRole('button', { name: /^Remove A30/ }));

    expect(sent(removeCommitmentRoute)).toHaveLength(1);
  });

  it('offers_no_removal_of_what_another_company_recorded', async () => {
    const commitments = WEEKLY_PLAN.commitments.map((c) => ({ ...c, isRemovable: false }));
    const { dialog } = await open({ weeklyPlan: { ...WEEKLY_PLAN, commitments } });

    expect(item(dialog, 'A30').getByRole('button', { name: /^Mark A30 done/ })).toBeVisible();
    expect(dialog.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument();
  });

  it('commits_with_a_new_key_each_time_the_same_work_is_committed_again', async () => {
    const { dialog, sent } = await open();

    await choose(dialog);
    await waitFor(() => {
      expect(dialog.getByLabelText(/^Activity/)).toHaveValue('');
    });
    await choose(dialog);

    const calls = sent(commitActivityRoute);
    expect(calls.map((call) => call?.body)).toEqual([calls[0]?.body, calls[0]?.body]);
    expect(calls[0]?.body).toMatchObject({ week: '2027-01-11' });
    expect(new Set(calls.map((call) => call?.idempotencyKey)).size).toBe(2);
  });

  it('records_nothing_for_a_week_to_come', async () => {
    const future = await open({
      weeklyPlan: { ...WEEKLY_PLAN, isOpenForResults: false },
    });
    expect(future.dialog.queryByRole('button', { name: /^Mark/ })).not.toBeInTheDocument();
    expect(future.dialog.getByRole('button', { name: 'Commit' })).toBeVisible();
  });

  it('adds_and_removes_nothing_in_a_week_that_is_over', async () => {
    const { dialog } = await open({
      weeklyPlan: { ...WEEKLY_PLAN, isOpenForCommitments: false },
    });

    expect(dialog.queryByRole('button', { name: /^Remove|Commit/ })).not.toBeInTheDocument();
    expect(dialog.getByRole('button', { name: /^Mark A30 done/ })).toBeVisible();
  });

  it('says_so_when_a_change_is_refused', async () => {
    const { dialog } = await open({
      refuseChanges: refusal(422, 'PROGRAMME_ALREADY_COMMITTED', commitActivityRoute.operationId),
    });

    await choose(dialog);

    expect(await dialog.findByText('The change was not saved.')).toBeVisible();
  });
});
