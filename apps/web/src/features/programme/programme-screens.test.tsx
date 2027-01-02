import {
  changeProgrammeRoute,
  createProgrammeRoute,
  exportImportedProgrammeRoute,
  exportProgrammeXerRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import {
  fakeProgramme,
  programme,
  WEEKLY_PLAN,
  type FakeProgramme,
} from '../../test/fake-programme';
import { renderApp } from '../../test/render-app';

const PATH = `/projects/${TEST_PROJECT.projectId}/programme`;
const PLANNER = ['schedule:view', 'schedule:edit', 'schedule:import'];
const READER = ['schedule:view'];

async function open(server: FakeProgramme = {}, permissions = PLANNER, language?: 'ar') {
  const fake = fakeProgramme(server);
  const app = await renderApp({
    path: PATH,
    permissions,
    apiClient: fake.client,
    ...(language === undefined ? {} : { language }),
  });
  const sent = (route: RouteContract) =>
    fake.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent, file: fake.file, change: fake.change };
}

const table = () => screen.findByRole('table', { name: 'Activities of the programme' });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the programme screen', () => {
  it('lists_activities_with_dates_float_and_what_comes_before', async () => {
    await open();

    const rows = within(await table()).getAllByRole('row');
    expect(rows[1]).toHaveTextContent(/A10.*Work A10.*Critical/);
    expect(rows[2]).toHaveTextContent(/A20.*Work A20.*3.*A10 FS\+1/);
    expect(screen.getByText(/1 activity is critical/)).toBeInTheDocument();
  });

  it('gives_a_reader_the_files_and_no_way_to_change', async () => {
    await open({}, READER);

    await table();
    expect(screen.queryByRole('button', { name: 'Add activity' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'A10' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Files' }));
    const dialog = screen.getByRole('dialog', { name: 'Files' });
    expect(within(dialog).getByRole('button', { name: 'Primavera (XER)' })).toBeInTheDocument();
    expect(within(dialog).queryByText('Import a file')).not.toBeInTheDocument();
  });

  it('names_the_company_that_does_an_activity', async () => {
    const { sent } = await open({}, [...PLANNER, 'look_ahead:view']);

    await userEvent.click(await screen.findByRole('button', { name: 'A20' }));
    const dialog = within(screen.getByRole('dialog'));
    const company = dialog.getByLabelText('Responsible company');
    await dialog.findByRole('option', { name: 'Builder LLC' });
    await userEvent.selectOptions(company, 'Builder LLC');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(changeProgrammeRoute)[0]?.body).toMatchObject({
        upsertActivities: [{ code: 'A20', responsibleOrgId: WEEKLY_PLAN.contractors[0]?.orgId }],
      });
    });
  });

  it('keeps_a_company_that_is_no_longer_in_the_list', async () => {
    const built = programme();
    const gone = '0a000000-0000-4000-8000-00000000dead';
    const activities = built.activities.map((one) => ({ ...one, responsibleOrgId: gone }));
    const { sent } = await open({ programme: { ...built, activities } }, [
      ...PLANNER,
      'look_ahead:view',
    ]);

    await userEvent.click(await screen.findByRole('button', { name: 'A20' }));
    const dialog = within(screen.getByRole('dialog'));
    await dialog.findByRole('option', { name: 'Builder LLC' });
    expect(dialog.getByLabelText('Responsible company')).toHaveValue(gone);
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(changeProgrammeRoute)[0]?.body).toMatchObject({
        upsertActivities: [{ responsibleOrgId: gone }],
      });
    });
  });

  it('says_the_companies_could_not_be_listed_and_keeps_the_one_named', async () => {
    const built = programme();
    const named = '0a000000-0000-4000-8000-00000000beef';
    const activities = built.activities.map((one) => ({ ...one, responsibleOrgId: named }));
    const { sent } = await open({
      programme: { ...built, activities },
      refuseWeeklyPlan: refusal(403, 'FORBIDDEN', 'getWeeklyPlan'),
    });

    await userEvent.click(await screen.findByRole('button', { name: 'A20' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByText(/companies could not be listed/)).toBeInTheDocument();
    expect(dialog.queryByLabelText('Responsible company')).not.toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(changeProgrammeRoute)[0]?.body).toMatchObject({
        upsertActivities: [{ responsibleOrgId: named }],
      });
    });
  });

  it('does_not_call_a_company_gone_while_the_list_is_still_coming', async () => {
    const built = programme();
    const activities = built.activities.map((one) => ({
      ...one,
      responsibleOrgId: WEEKLY_PLAN.contractors[0]?.orgId ?? null,
    }));
    await open({ programme: { ...built, activities }, isWeeklyPlanSlow: true });

    await userEvent.click(await screen.findByRole('button', { name: 'A20' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('option', { name: 'Loading the company' })).toBeInTheDocument();
    expect(dialog.queryByRole('option', { name: /no longer on the list/ })).not.toBeInTheDocument();
  });

  it('asks_nobody_who_may_not_add_activities_to_add_one', async () => {
    await open({ programme: { ...programme(), activities: [], links: [] } }, READER);

    expect(await screen.findByText('No activities yet')).toBeInTheDocument();
    expect(screen.getByText('There is nothing to show yet.')).toBeInTheDocument();
    expect(screen.queryByText(/Add an activity/)).not.toBeInTheDocument();
  });

  it('starts_the_programme_from_a_date', async () => {
    const { sent } = await open({ programme: null });

    await userEvent.type(await screen.findByLabelText(/Project start/), '2027-01-04');
    await userEvent.click(screen.getByRole('button', { name: 'Start the programme' }));

    await waitFor(() => {
      expect(sent(createProgrammeRoute)[0]?.body).toEqual({ projectStart: '2027-01-04' });
    });
  });

  it('tells_a_person_without_the_right_that_the_page_is_not_open_to_them', async () => {
    await open({ programme: null }, []);

    expect(await screen.findByText('The programme is not open to you')).toBeInTheDocument();
    expect(screen.queryByText('No programme yet')).not.toBeInTheDocument();
  });

  it('tells_a_reader_that_nothing_is_started', async () => {
    await open({ programme: null }, READER);

    expect(
      await screen.findByText('The main contractor has not started the programme of this project.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start the programme' })).not.toBeInTheDocument();
  });

  it('sends_a_changed_activity_with_the_version_it_was_read_at', async () => {
    const { sent } = await open();

    await userEvent.click(await screen.findByRole('button', { name: 'A20' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit activity' });
    const duration = within(dialog).getByLabelText(/Duration/);
    await userEvent.clear(duration);
    await userEvent.type(duration, '4');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove predecessor 1' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(changeProgrammeRoute)).toHaveLength(1);
    });
    const [change] = sent(changeProgrammeRoute);
    expect(change?.ifMatch).toBe(4);
    expect(change?.body).toMatchObject({
      upsertActivities: [{ code: 'A20', durationDays: 4 }],
      removeLinks: [{ type: 'FS' }],
    });
  });

  it('keeps_the_dialog_open_and_says_why_a_change_was_refused', async () => {
    await open({
      refuseChanges: refusal(422, 'PROGRAMME_CYCLE', changeProgrammeRoute.operationId),
    });

    await userEvent.click(await screen.findByRole('button', { name: 'A10' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit activity' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('The change was not saved');
    expect(alert).toHaveTextContent('depend on each other in a circle');
    expect(alert).not.toHaveTextContent('The page could not be shown');
  });

  it.each(['2d', '', '1.5'])('refuses_a_lag_of_%j_on_its_field', async (lag) => {
    const { sent } = await open();

    await userEvent.click(await screen.findByRole('button', { name: 'A20' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit activity' });
    const field = within(dialog).getByLabelText(/Lag/);
    await userEvent.clear(field);
    if (lag !== '') await userEvent.type(field, lag);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(field).toHaveAccessibleDescription(/Enter a whole number of days/);
    expect(field).toBeInvalid();
    expect(sent(changeProgrammeRoute)).toHaveLength(0);
  });

  it('saves_against_the_version_the_open_form_started_from', async () => {
    const { sent, change, queryClient } = await open();

    await userEvent.click(await screen.findByRole('button', { name: 'A10' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit activity' });
    const base = programme();
    change({
      ...base,
      rowVersion: 9,
      activities: base.activities.map((one) => ({ ...one, nameEn: `${one.nameEn} again` })),
    });
    await queryClient.invalidateQueries();
    await screen.findByText('Work A10 again');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(changeProgrammeRoute)[0]?.ifMatch).toBe(4);
    });
  });

  it('builds_the_change_from_the_record_the_form_started_from', async () => {
    const { sent, change, queryClient } = await open();

    await userEvent.click(await screen.findByRole('button', { name: 'A20' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit activity' });
    const base = programme();
    const [first, second] = base.activities;
    if (first === undefined || second === undefined) throw new Error('Two activities.');
    // Somebody else adds a link into A20 while the form is open.
    change({
      ...base,
      rowVersion: 9,
      activities: base.activities.map((one) => ({ ...one, nameEn: `${one.nameEn} again` })),
      links: [
        ...base.links,
        { predecessorId: first.id, successorId: second.id, type: 'SS', lagDays: 0 },
      ],
    });
    await queryClient.invalidateQueries();
    await screen.findByText('Work A10 again');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(changeProgrammeRoute)).toHaveLength(1);
    });
    // Built from the live programme, the form would remove the link it never showed.
    expect(sent(changeProgrammeRoute)[0]?.body).not.toHaveProperty('removeLinks');
  });

  it('says_why_a_calendar_without_a_name_or_a_working_day_is_not_saved', async () => {
    const { sent } = await open();

    await userEvent.click(await screen.findByRole('button', { name: 'Calendars' }));
    const dialog = screen.getByRole('dialog', { name: 'Calendars' });
    await userEvent.clear(within(dialog).getByLabelText(/Calendar name/));
    for (const day of within(dialog).getAllByRole('checkbox', { checked: false })) {
      await userEvent.click(day);
    }
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(within(dialog).getByLabelText(/Calendar name/)).toHaveAccessibleDescription(
      /This is needed/,
    );
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Leave at least one day worked.');
    expect(sent(changeProgrammeRoute)).toHaveLength(0);
  });

  it('asks_twice_before_an_activity_is_deleted', async () => {
    const { sent } = await open();

    await userEvent.click(await screen.findByRole('button', { name: 'A10' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit activity' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete activity' }));
    expect(sent(changeProgrammeRoute)).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete it and its links' }));

    await waitFor(() => {
      expect(sent(changeProgrammeRoute)[0]?.body).toEqual({
        removeActivityIds: [programme().activities[0]?.id],
      });
    });
  });

  it('adds_a_holiday_to_the_calendar', async () => {
    const { sent } = await open();

    await userEvent.click(await screen.findByRole('button', { name: 'Calendars' }));
    const dialog = screen.getByRole('dialog', { name: 'Calendars' });
    await userEvent.type(within(dialog).getByLabelText('Holiday date'), '2027-01-05');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add holiday' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(changeProgrammeRoute)[0]?.body).toMatchObject({
        upsertCalendars: [{ name: 'Site week', holidays: ['2027-01-05'] }],
      });
    });
  });

  it('downloads_the_built_file_and_the_imported_one', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const importId = '0190c7a1-0000-7000-8000-00000000f1f1';
    const { file } = await open({
      imports: [
        {
          id: importId,
          projectId: TEST_PROJECT.projectId,
          format: 'xer',
          status: 'applied',
          report: null,
        },
      ],
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Files' }));
    const dialog = screen.getByRole('dialog', { name: 'Files' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Primavera (XER)' }));
    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Download the imported file' }),
    );

    await waitFor(() => {
      expect(file.mock.calls).toHaveLength(2);
    });
    const routes = file.mock.calls.map((call) => (call as unknown as [RouteContract])[0]);
    expect(routes).toEqual([exportProgrammeXerRoute, exportImportedProgrammeRoute]);
  });

  it('says_what_a_downloaded_file_does_not_hold', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await open({ fileHeaders: { 'x-pm-not-kept': 'CODE_NOT_KEPT=2' } });

    await userEvent.click(await screen.findByRole('button', { name: 'Files' }));
    const dialog = screen.getByRole('dialog', { name: 'Files' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Microsoft Project (XML)' }));

    expect(await within(dialog).findByText(/CODE_NOT_KEPT \(2\)/)).toBeInTheDocument();
  });

  it('speaks_Arabic_with_the_Arabic_names', async () => {
    await open({}, PLANNER, 'ar');

    const grid = await screen.findByRole('table', { name: 'أنشطة البرنامج الزمني' });
    expect(grid).toHaveTextContent('عمل A10');
    expect(screen.getByRole('button', { name: 'إضافة نشاط' })).toBeInTheDocument();
  });
});

describe('the programme of another company', () => {
  it('says_it_is_the_own_part_and_offers_no_change_of_the_programme', async () => {
    const fake = fakeProgramme({
      programme: { ...programme(), isOwnCompanyView: true, projectFinish: null },
    });
    await renderApp({
      path: `/projects/${TEST_PROJECT.projectId}/programme`,
      permissions: ['schedule:view', 'schedule:edit', 'schedule:import', 'look_ahead:view'],
      apiClient: fake.client,
    });

    expect(await screen.findByText("Only your company's activities are shown.")).toBeVisible();
    expect(screen.getByRole('button', { name: 'Versions' })).toBeVisible();
    expect(
      screen.queryByRole('button', { name: /^(Calendars|Dates|Add activity)$/ }),
    ).not.toBeInTheDocument();
    // Its own activities still download as files; nothing is brought in.
    await userEvent.click(screen.getByRole('button', { name: 'Files' }));
    const files = within(await screen.findByRole('dialog'));
    expect(files.getByRole('button', { name: /XER/ })).toBeVisible();
    expect(files.queryByText(/Import/)).not.toBeInTheDocument();
  });
});
