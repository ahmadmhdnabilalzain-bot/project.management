import {
  absentSchema,
  headcountSchema,
  lateRoute,
  lateSchema,
  musterRoute,
  musterSchema,
  presenceRoute,
  presenceSchema,
  PROBLEM_CODES,
  reviewQueueSchema,
  UNVERIFIED_REASONS,
  deviceListSchema,
  cosignEntryRoute,
} from '@pm/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import arStrings from '../../locales/ar/attendance.json';
import enStrings from '../../locales/en/attendance.json';
import { seriousViolations } from '../../test/axe';
import {
  attendanceHeadcount,
  fakeAttendance,
  gate,
  device,
  present,
  reviewEntry,
  type FakeAttendance,
} from '../../test/fake-attendance';
import { TEST_PROJECT } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

const TODAY = `/projects/${TEST_PROJECT.projectId}/attendance`;
const HOLDER = ['attendance_headcount:view', 'attendance_event:view'];
const COUNTS_ONLY = ['attendance_headcount:view'];

async function open(
  path: string,
  server: FakeAttendance = {},
  {
    permissions = HOLDER,
    language = 'en',
  }: { readonly permissions?: readonly string[]; readonly language?: 'en' | 'ar' } = {},
) {
  const fake = fakeAttendance(server);
  const app = await renderApp({ path, permissions, language, apiClient: fake.client });
  return { ...app, call: fake.call };
}

/** The element a query by position found; a missing one fails the test with a reason. */
function found(element: HTMLElement | undefined): HTMLElement {
  if (!element) throw new Error('the element is not on the page');
  return element;
}

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('the fake server', () => {
  it('answers_as_the_contracts_say', async () => {
    const { client } = fakeAttendance();
    const schemas = {
      getProjectHeadcount: headcountSchema,
      listAttendancePresence: presenceSchema,
      getAttendanceMuster: musterSchema,
      listLateWorkers: lateSchema,
      listAbsentWorkers: absentSchema,
      listAttendanceReviewQueue: reviewQueueSchema,
      listAttendanceDevices: deviceListSchema,
    };
    for (const [operationId, schema] of Object.entries(schemas)) {
      const { data } = await client.call({ operationId } as never, {});
      expect(() => schema.parse(data), operationId).not.toThrow();
    }
  });
});

describe('attendance today', () => {
  it('shows_counts_by_company_and_says_a_hidden_number_is_hidden', async () => {
    await open(TODAY, {}, { permissions: COUNTS_ONLY });

    const table = await screen.findByRole('table', { name: 'People by company' });
    const other = within(table).getByRole('row', { name: /Cool Air MEP/ });
    expect(other).toHaveTextContent('Not shown');
    expect(other).not.toHaveTextContent('0');
    expect(within(table).getByRole('row', { name: /Gulf Build/ })).toHaveTextContent(
      'Mason 8 · Other trades 4',
    );
    expect(screen.getByText(/Small numbers are not shown/)).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('asks_for_no_name_and_offers_no_list_without_the_permission', async () => {
    const { call } = await open(TODAY, {}, { permissions: COUNTS_ONLY });

    await screen.findByRole('table', { name: 'People by company' });
    expect(screen.queryByRole('heading', { name: 'On site now' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Emergency list' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Late and absent' })).toBeNull();
    expect(call.mock.calls.map(([route]) => route.operationId)).not.toContain(
      presenceRoute.operationId,
    );
  });

  it('names_the_holder_s_people_and_nobody_else_s', async () => {
    await open(TODAY);

    const list = await screen.findByRole('list', { name: 'On site now' });
    const [own, other] = within(list).getAllByRole('listitem');
    expect(own).toHaveTextContent('Synthetic Person One');
    expect(own).toHaveTextContent('Main gate');
    expect(other).toHaveTextContent('Worker of another company');
    expect(other).toHaveTextContent('Cool Air MEP');
    expect(other).toHaveTextContent('Entered by hand');
    expect(await seriousViolations()).toEqual([]);
  });

  it('warns_when_people_may_be_missing_from_the_list', async () => {
    await open(TODAY, {
      presence: {
        at: '2026-03-02T05:20:00.000Z',
        data: [],
        page: { limit: 50, nextCursor: null },
        complete: false,
      },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('People may be missing');
  });

  it('says_the_counts_could_not_be_read', async () => {
    await open(TODAY, { refuse: 503 }, { permissions: COUNTS_ONLY });

    expect(await screen.findByText('Attendance could not be read')).toBeInTheDocument();
  });

  it('is_arabic_from_right_to_left_with_arabic_company_names', async () => {
    await open(TODAY, { headcount: attendanceHeadcount() }, { language: 'ar' });

    expect(await heading('حضور اليوم')).toBeInTheDocument();
    expect(await screen.findAllByText('التكييف البارد')).not.toHaveLength(0);
    expect(document.documentElement.dir).toBe('rtl');
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('the pages of names', () => {
  it.each(['muster', 'day'])('send_a_reader_of_counts_back_to_the_counts_from_%s', async (page) => {
    const { call } = await open(`${TODAY}/${page}`, {}, { permissions: COUNTS_ONLY });

    expect(await heading('Attendance today')).toBeInTheDocument();
    expect(call.mock.calls.map(([route]) => route.operationId)).not.toContain(
      musterRoute.operationId,
    );
  });
});

describe('the emergency list', () => {
  it('keeps_the_three_groups_apart_and_counts_each', async () => {
    await open(`${TODAY}/muster`);

    expect(await screen.findByRole('heading', { name: 'Accounted for (1)' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'To check (0)' })).toBeInTheDocument();
    const possible = screen.getByRole('list', { name: 'Possibly on site' });
    expect(possible).toHaveTextContent('Records before this one are missing');
    expect(possible).not.toHaveTextContent('SEQ_GAP');
    expect(await seriousViolations()).toEqual([]);
  });

  it('lists_whoever_has_no_exit_recorded_below_the_people_of_today', async () => {
    await open(`${TODAY}/muster`, {
      muster: {
        at: '2026-03-04T05:20:00.000Z',
        accountedFor: [],
        lowAssurance: [],
        unconfirmed: [],
        noExit: [{ ...present(), reason: null }],
        gates: [gate()],
        otherSilentGates: 0,
        complete: true,
      },
    });

    const list = await screen.findByRole('list', { name: 'No exit recorded' });
    const headings = screen.getAllByRole('heading').map((heading) => heading.textContent);
    expect(headings.indexOf('No exit recorded (1)')).toBeGreaterThan(
      headings.indexOf('Possibly on site (0)'),
    );
    expect(list).toHaveTextContent(/No exit recorded since 2 Mar(ch)? 2026, 7:00/);
    expect(list).toHaveTextContent('Synthetic Person One');
  });

  it('names_each_gate_that_is_silent_and_when_it_was_last_heard', async () => {
    await open(`${TODAY}/muster`, {
      muster: {
        at: '2026-03-02T05:20:00.000Z',
        accountedFor: [],
        lowAssurance: [],
        unconfirmed: [],
        noExit: [],
        gates: [
          gate({ lastReceivedAt: '2026-03-02T04:00:00.000Z', silent: true }),
          gate({ deviceId: '0190c7a1-0000-7000-8000-00000000d002', name: 'East gate' }),
          gate({
            deviceId: '0190c7a1-0000-7000-8000-00000000d003',
            name: 'North gate',
            lastReceivedAt: null,
            silent: true,
          }),
        ],
        otherSilentGates: 0,
        complete: false,
      },
    });

    const warning = await screen.findByRole('alert');
    expect(warning).toHaveTextContent('People may be inside and missing from this list');
    const [main, north, ...rest] = within(warning).getAllByRole('listitem');
    expect(main).toHaveTextContent(/Main gate.*Last heard 2 Mar(ch)? 2026, 8:00/);
    expect(north).toHaveTextContent(/North gate.*Never heard from/);
    expect(rest).toEqual([]);
    expect(warning).not.toHaveTextContent('East gate');
    expect(warning).not.toHaveTextContent('more swipes');
    expect(await seriousViolations()).toEqual([]);
  });

  it('warns_of_too_many_swipes_when_no_gate_is_silent', async () => {
    await open(`${TODAY}/muster`, {
      muster: {
        at: '2026-03-02T05:20:00.000Z',
        accountedFor: [],
        lowAssurance: [],
        unconfirmed: [],
        noExit: [],
        gates: [gate()],
        otherSilentGates: 0,
        complete: false,
      },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('more swipes');
  });

  it('counts_the_silent_gates_of_other_companies_without_naming_them', async () => {
    await open(`${TODAY}/muster`, {
      muster: {
        at: '2026-03-02T05:20:00.000Z',
        accountedFor: [],
        lowAssurance: [],
        unconfirmed: [],
        noExit: [],
        gates: [gate()],
        otherSilentGates: 2,
        complete: false,
      },
    });

    const warning = await screen.findByRole('alert');
    expect(warning).toHaveTextContent('People may be inside and missing from this list');
    expect(warning).toHaveTextContent('Silent gates of other companies: 2');
    expect(warning).not.toHaveTextContent('Main gate');
    expect(warning).not.toHaveTextContent('more swipes');
  });
});

describe('why an arrival is not counted', () => {
  it.each([
    ['en', enStrings.unverified],
    ['ar', arStrings.unverified],
  ])('has_words_in_%s_for_every_code_the_server_sends', (_language, words) => {
    expect(Object.keys(words).sort()).toEqual([...UNVERIFIED_REASONS].sort());
  });

  it('says_it_in_arabic_on_the_emergency_list', async () => {
    await open(
      `${TODAY}/muster`,
      {
        muster: {
          at: '2026-03-02T05:20:00.000Z',
          accountedFor: [],
          lowAssurance: [],
          unconfirmed: [{ ...present(), reason: 'CLOCK_SKEW' }],
          noExit: [],
          gates: [gate()],
          otherSilentGates: 0,
          complete: true,
        },
      },
      { language: 'ar' },
    );

    expect(
      await screen.findByText(new RegExp(arStrings.unverified.CLOCK_SKEW)),
    ).toBeInTheDocument();
  });
});

describe('late and absent', () => {
  it('lists_both_for_today_and_asks_again_for_the_chosen_day', async () => {
    const { call } = await open(`${TODAY}/day`);

    expect(await screen.findByRole('list', { name: 'Late' })).toHaveTextContent(
      'Synthetic Person Two',
    );
    const absent = screen.getByRole('list', { name: 'Absent' });
    expect(absent).toHaveTextContent('Mason');
    expect(absent).toHaveTextContent('Arrival waits for confirmation');

    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-03-01' } });

    await waitFor(() => {
      expect(call).toHaveBeenCalledWith(
        lateRoute,
        expect.objectContaining({ query: { day: '2026-03-01' } }),
      );
    });
    expect(await seriousViolations()).toEqual([]);
  });

  it('says_when_people_may_be_missing_from_either_list', async () => {
    await open(`${TODAY}/day`, {
      absent: {
        day: '2026-03-02',
        workingDay: true,
        absentAt: '2026-03-02T06:00:00.000Z',
        due: true,
        data: [],
        complete: false,
      },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('People may be missing');
  });

  it('names_the_trade_in_the_reader_s_language', async () => {
    await open(`${TODAY}/day`, {}, { language: 'ar' });

    const absent = await screen.findByRole('list', { name: arStrings.day.absent });
    await waitFor(() => {
      expect(absent).toHaveTextContent('بنّاء');
    });
    expect(absent).not.toHaveTextContent('mason');
  });

  it('calls_nobody_absent_before_the_hour', async () => {
    await open(`${TODAY}/day`, {
      absent: {
        day: '2026-03-02',
        workingDay: true,
        absentAt: '2026-03-02T06:00:00.000Z',
        due: false,
        data: [],
        complete: true,
      },
    });

    expect(await screen.findByText(/Nobody counts as absent before/)).toHaveTextContent('10:00');
  });
});

describe('entries to confirm', () => {
  const REVIEW = `${TODAY}/review`;
  const REVIEWER = [...HOLDER, 'attendance_review:view', 'attendance_event:approve'];
  const row = async () =>
    within(await screen.findByRole('list', { name: 'Entries to confirm' })).getByRole('listitem');
  const sent = (call: Awaited<ReturnType<typeof open>>['call']) =>
    call.mock.calls.filter(([route]) => route.operationId === cosignEntryRoute.operationId);

  it('shows_what_was_typed_and_why', async () => {
    await open(REVIEW, {}, { permissions: REVIEWER });

    const entry = await row();
    expect(entry).toHaveTextContent('Synthetic Person One');
    expect(entry).toHaveTextContent('Forgot to swipe');
    expect(entry).toHaveTextContent(/Left /);
    expect(await seriousViolations()).toEqual([]);
  });

  it('sends_a_confirmation_with_a_key_only_after_it_is_asked_again', async () => {
    const { call } = await open(REVIEW, {}, { permissions: REVIEWER });

    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm the entry of Synthetic Person One' }),
    );
    expect(sent(call)).toHaveLength(0);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    const [, options] = sent(call)[0] ?? [];
    expect(options).toMatchObject({ body: { decision: 'confirmed' } });
    expect(options?.idempotencyKey).toBeTruthy();
  });

  it('refuses_only_with_a_reason', async () => {
    const { call } = await open(REVIEW, {}, { permissions: REVIEWER });

    fireEvent.click(
      await screen.findByRole('button', { name: 'Refuse the entry of Synthetic Person One' }),
    );
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Refuse' }));
    expect(within(dialog).getByText('Choose a reason.')).toBeInTheDocument();
    expect(sent(call)).toHaveLength(0);

    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'WRONG_TIME' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Refuse' }));
    await waitFor(() => {
      expect(sent(call)).toHaveLength(1);
    });
    expect(sent(call)[0]?.[1]).toMatchObject({
      body: { decision: 'rejected', reason: 'WRONG_TIME' },
    });
  });

  const confirmOne = async () => {
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm the entry of Synthetic Person One' }),
    );
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    return dialog;
  };

  it('says_a_409_entry_was_decided_already_and_offers_no_second_try', async () => {
    await open(
      REVIEW,
      { refuseDecision: { status: 409, code: PROBLEM_CODES.conflict } },
      { permissions: REVIEWER },
    );

    const dialog = await confirmOne();

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/already decided/);
    expect(within(dialog).getByRole('button', { name: 'Confirm' })).toBeDisabled();
  });

  it('keeps_the_server_s_words_for_a_403_and_invents_no_reason', async () => {
    await open(
      REVIEW,
      { refuseDecision: { status: 403, code: PROBLEM_CODES.forbidden } },
      { permissions: REVIEWER },
    );

    const dialog = await confirmOne();

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'You do not have permission to do this.',
    );
    expect(dialog).not.toHaveTextContent(/typed/);
  });

  it('offers_no_decision_on_an_entry_the_reader_typed_and_says_why', async () => {
    await open(REVIEW, { queue: [reviewEntry({ typedByYou: true })] }, { permissions: REVIEWER });

    const entry = await row();
    expect(entry).toHaveTextContent('Another person has to decide this entry');
    expect(within(entry).queryByRole('button')).toBeNull();
    expect(await seriousViolations()).toEqual([]);
  });

  it('offers_no_decision_to_a_reader_of_the_queue', async () => {
    await open(REVIEW, {}, { permissions: [...HOLDER, 'attendance_review:view'] });

    const entry = await row();
    expect(within(entry).queryByRole('button')).toBeNull();
  });

  it('takes_whoever_may_not_read_the_queue_back_to_the_counts', async () => {
    const { call } = await open(REVIEW, {}, { permissions: HOLDER });

    await heading('Attendance today');
    expect(call.mock.calls.map(([route]) => route.operationId)).not.toContain(
      'listAttendanceReviewQueue',
    );
    expect(screen.queryByRole('link', { name: 'Entries to confirm' })).toBeNull();
  });
});

describe('gate devices', () => {
  const DEVICES = `${TODAY}/devices`;
  const VIEW = [...HOLDER, 'attendance_device:view'];
  const ALL = [...VIEW, 'attendance_device:manage', 'attendance_device:approve'];
  const calls = (call: Awaited<ReturnType<typeof open>>['call'], operationId: string) =>
    call.mock.calls.filter(([route]) => route.operationId === operationId);
  const list = () => screen.findByRole('list', { name: 'Gate devices' });

  it('offers_each_state_its_own_steps', async () => {
    await open(
      DEVICES,
      {
        devices: [
          device({ name: 'A' }),
          device({ id: 'b', name: 'B', status: 'active' }),
          device({ id: 'c', name: 'C', status: 'suspended', suspendReason: 'faulty' }),
          device({ id: 'd', name: 'D', status: 'suspended', suspendReason: 'stolen' }),
          device({ id: 'e', name: 'E', status: 'revoked' }),
        ],
      },
      { permissions: ALL },
    );

    const rows = within(await list()).getAllByRole('listitem');
    expect(
      rows.map((one) =>
        within(one)
          .queryAllByRole('button')
          .map((button) => button.textContent),
      ),
    ).toEqual([['Approve', 'Revoke'], ['Suspend', 'Revoke'], ['Resume', 'Revoke'], ['Revoke'], []]);
    expect(await seriousViolations()).toEqual([]);
  });

  it('offers_a_reader_nothing_to_change', async () => {
    const { call } = await open(DEVICES, {}, { permissions: VIEW });

    expect(within(await list()).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Register a device' })).toBeNull();
    expect(calls(call, 'listAttendanceGateLocations')).toHaveLength(0);
  });

  it('suspends_only_with_a_reason_against_the_version_seen', async () => {
    const { call } = await open(
      DEVICES,
      { devices: [device({ status: 'active' })] },
      { permissions: ALL },
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Suspend Main gate' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend' }));
    expect(calls(call, 'suspendAttendanceDevice')).toHaveLength(0);
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'faulty' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(calls(call, 'suspendAttendanceDevice')[0]?.[1]).toMatchObject({
      body: { reason: 'faulty' },
      ifMatch: 3,
    });
  });

  const fillEnrol = async () => {
    const button = await screen.findByRole('button', { name: 'Register a device' });
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
    fireEvent.click(button);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'East gate' } });
    const [kind, place] = within(dialog).getAllByRole('combobox');
    fireEvent.change(found(kind), { target: { value: 'turnstile' } });
    fireEvent.change(found(place), {
      target: {
        value: within(dialog).getByRole('option', { name: 'North (G1)' }).getAttribute('value'),
      },
    });
    return dialog;
  };

  it('sends_the_same_client_id_again_after_a_lost_answer', async () => {
    const { call } = await open(
      DEVICES,
      { devices: [], loseFirstEnrol: true },
      { permissions: ALL },
    );

    const dialog = await fillEnrol();
    const register = within(dialog).getByRole('button', { name: 'Register' });
    fireEvent.click(register);
    await within(dialog).findByText('The change was not confirmed as saved');
    fireEvent.click(register);
    await screen.findByText('synthetic-value');

    const ids = calls(call, 'enrolAttendanceDevice').map(
      ([, options]) => (options?.body as { clientId: string }).clientId,
    );
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
  });

  it('keeps_no_copy_of_the_one_time_key_after_the_dialog_closes', async () => {
    const { queryClient } = await open(DEVICES, { devices: [] }, { permissions: ALL });
    const held = () =>
      JSON.stringify(
        queryClient
          .getMutationCache()
          .getAll()
          .map((one) => one.state.data ?? null),
      );

    const dialog = await fillEnrol();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Register' }));
    await screen.findByText('synthetic-value');
    expect(held()).toContain('synthetic-value');
    fireEvent.click(
      found(within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Close' }).at(-1)),
    );

    await waitFor(() => {
      expect(held()).not.toContain('synthetic-value');
    });
  });

  it.each([true, false])('says_when_the_list_of_places_is_cut_%s', async (morePlaces) => {
    await open(DEVICES, { devices: [], morePlaces }, { permissions: ALL });

    const dialog = await fillEnrol();

    expect(within(dialog).queryByText('Only the first 1 places are listed.') !== null).toBe(
      morePlaces,
    );
  });

  it('registers_a_device_and_shows_its_secret_once', async () => {
    const { call } = await open(DEVICES, { devices: [] }, { permissions: ALL });

    const button = await screen.findByRole('button', { name: 'Register a device' });
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
    fireEvent.click(button);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: ' East gate ' } });
    const [kind, place] = within(dialog).getAllByRole('combobox');
    fireEvent.change(found(kind), { target: { value: 'turnstile' } });
    fireEvent.change(found(place), {
      target: {
        value: within(dialog).getByRole('option', { name: 'North (G1)' }).getAttribute('value'),
      },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Register' }));

    expect(await screen.findByText('synthetic-value')).toBeInTheDocument();
    expect(calls(call, 'enrolAttendanceDevice')[0]?.[1]).toMatchObject({
      body: { name: 'East gate', kind: 'turnstile' },
    });
    fireEvent.click(
      found(within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Close' }).at(-1)),
    );
    expect(screen.queryByText('synthetic-value')).toBeNull();
  });
});
