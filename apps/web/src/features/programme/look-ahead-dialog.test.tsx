import { getLookAheadRoute, type RouteContract } from '@pm/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { fakeProgramme, LOOK_AHEAD, type FakeProgramme } from '../../test/fake-programme';
import { renderApp } from '../../test/render-app';

const READER = ['schedule:view', 'look_ahead:view'];

async function page(server: FakeProgramme = {}, permissions = READER) {
  const fake = fakeProgramme(server);
  await renderApp({
    path: `/projects/${TEST_PROJECT.projectId}/programme`,
    permissions,
    apiClient: fake.client,
  });
  return fake;
}

async function open(server: FakeProgramme = {}) {
  const fake = await page(server);
  await userEvent.click(await screen.findByRole('button', { name: 'Look-ahead' }));
  const dialog = await screen.findByRole('dialog', { name: 'Look-ahead' });
  const asked = (route: RouteContract) =>
    fake.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options?.query);
  return { dialog: within(dialog), asked };
}

describe('the look-ahead of the programme', () => {
  it('shows_what_is_due_and_what_holds_it', async () => {
    const { dialog, asked } = await open();

    const held = (await dialog.findByText('A20')).closest('li');

    expect(asked(getLookAheadRoute)).toEqual([{ weeks: '4' }]);
    expect(held).toHaveTextContent('A10 Excavate has to finish first');
    expect(held).toHaveTextContent('BLK-7: No access to the basement');
    expect(held).toHaveTextContent('Critical');
    expect(dialog.getByText('A10').closest('li')).toHaveTextContent('Past its finish date');
    expect(dialog.getByRole('link', { name: /BLK-7/ })).toHaveAttribute(
      'href',
      `/projects/${TEST_PROJECT.projectId}/blockers/${LOOK_AHEAD.activities[1]?.blockers[0]?.id}`,
    );
  });

  it('marks_in_red_the_activity_with_an_open_blocker_and_no_other', async () => {
    const { dialog } = await open();

    const held = (await dialog.findByText('A20')).closest('li');
    const free = dialog.getByText('A10').closest('li');

    expect(held).toHaveTextContent('Blocked');
    expect(held).toHaveClass('border-critical');
    expect(free).not.toHaveTextContent('Blocked');
    expect(free).not.toHaveClass('border-critical');
  });

  it('says_when_work_of_another_company_still_holds_an_activity', async () => {
    const activities = LOOK_AHEAD.activities.map((a) => ({
      ...a,
      isHeldByOthers: a.code === 'A20',
    }));
    const { dialog } = await open({ lookAhead: { ...LOOK_AHEAD, activities } });

    const held = (await dialog.findByText('A20')).closest('li');

    expect(held).toHaveTextContent('Work of another company before it is still open.');
    expect(dialog.getByText('A10').closest('li')).not.toHaveTextContent('another company');
  });

  it('reads_again_for_another_number_of_weeks_and_closes_without_a_question', async () => {
    const { dialog, asked } = await open();

    await userEvent.selectOptions(dialog.getByLabelText('Weeks ahead'), '6');
    await dialog.findByText('A20');
    await userEvent.click(dialog.getByRole('button', { name: 'Close' }));

    expect(asked(getLookAheadRoute).at(-1)).toEqual({ weeks: '6' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('draws_a_long_list_a_page_at_a_time', async () => {
    const [first] = LOOK_AHEAD.activities;
    if (first === undefined) throw new Error('The example look-ahead has an activity.');
    const activities = Array.from({ length: 301 }, (_, n) => ({
      ...first,
      activityId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      code: `P${n}`,
    }));
    const { dialog } = await open({ lookAhead: { ...LOOK_AHEAD, activities } });

    expect(await dialog.findByText('P299')).toBeInTheDocument();
    expect(dialog.queryByText('P300')).not.toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Show more' }));
    expect(dialog.getByText('P300')).toBeInTheDocument();
  });

  it('says_so_when_nothing_is_due', async () => {
    const { dialog } = await open({ lookAhead: { ...LOOK_AHEAD, activities: [] } });

    expect(
      await dialog.findByText('Nothing starts or is still open in these weeks.'),
    ).toBeVisible();
  });

  it('says_so_when_it_cannot_be_read', async () => {
    const { dialog } = await open({
      refuseLookAhead: refusal(500, 'INTERNAL_ERROR', getLookAheadRoute.operationId),
    });

    expect(await dialog.findByText('The look-ahead could not be loaded.')).toBeVisible();
  });

  it('is_not_offered_without_the_right', async () => {
    await page({}, ['schedule:view']);
    await screen.findByRole('button', { name: 'Versions' });

    expect(screen.queryByRole('button', { name: 'Look-ahead' })).not.toBeInTheDocument();
  });
});
