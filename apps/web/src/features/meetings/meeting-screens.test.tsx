import {
  cancelMeetingRoute,
  createMeetingSeriesRoute,
  endMeetingSeriesRoute,
  listMeetingsRoute,
  recordAttendanceRoute,
  rescheduleMeetingRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/errors';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_ORGANISATION_ID, TEST_PROJECT } from '../../test/fake-api';
import {
  fakeMeetings,
  meetingItem,
  meetingPage,
  type FakeMeetings,
} from '../../test/fake-meetings';
import { renderApp } from '../../test/render-app';
import type { Language } from '../../i18n/resources';

const LIST = `/projects/${TEST_PROJECT.projectId}/meetings`;
const ONE = `${LIST}/${meetingPage().id}`;

async function open(path: string, server: FakeMeetings = {}, language: Language = 'en') {
  const meetings = fakeMeetings(server);
  const app = await renderApp({
    path,
    language,
    permissions: ['meeting:view'],
    apiClient: meetings.client,
  });
  const sent = (route: RouteContract) =>
    meetings.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

const buttons = () => screen.queryAllByRole('button').map((button) => button.textContent);

describe('the meeting schedule', () => {
  it('lists what is coming with its chair and day', async () => {
    const { sent } = await open(LIST);

    const row = await screen.findByRole('link', { name: /Weekly progress meeting/ });

    expect(row.textContent).toContain('Chaired by Gulf Build');
    expect(row.textContent).toContain('MOM-MT1-GB-PRG-0001');
    expect(sent(listMeetingsRoute)[0]?.query?.['from']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await seriousViolations()).toEqual([]);
  });

  it('asks for every meeting on the other view', async () => {
    const { sent } = await open(`${LIST}?view=all`);

    await screen.findByRole('link', { name: /Weekly progress meeting/ });

    expect(sent(listMeetingsRoute)[0]?.query?.['from']).toBeUndefined();
  });

  it('says so when nothing is ahead, and offers no new series without the right', async () => {
    await open(LIST, { list: { items: [], canCreate: false } });

    expect(await screen.findByRole('heading', { name: 'No meetings ahead' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'New meeting series' })).toBeNull();
  });

  it('tells a person without the right that meetings are not open to them', async () => {
    await open(LIST, { list: refusal(403, 'FORBIDDEN', 'listMeetings') });

    expect(
      await screen.findByRole('heading', { name: 'Meetings are not open to you' }),
    ).toBeDefined();
  });

  it('is not found for a person who may not see the project’s meetings at all', async () => {
    await open(LIST, { list: refusal(404, 'NOT_FOUND', 'listMeetings') });

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers to try again when the list cannot be read', async () => {
    await open(LIST, { list: refusal(500, 'INTERNAL_ERROR', 'listMeetings') });

    expect(await screen.findByRole('alert')).toBeDefined();
    expect(screen.getByRole('button', { name: /try again/i })).toBeDefined();
  });

  it('marks a meeting on a day off', async () => {
    await open(LIST, {
      list: { items: [meetingItem({ nonWorkingDay: true })] },
    });

    expect(await screen.findByText('Weekend or holiday')).toBeDefined();
  });

  it('reads right to left in Arabic with the Arabic title', async () => {
    await open(LIST, {}, 'ar');

    await screen.findByRole('link', { name: /اجتماع المتابعة الأسبوعي/ });

    expect(document.documentElement.dir).toBe('rtl');
  });
});

describe('a new series', () => {
  it('says what is missing and sends nothing', async () => {
    const user = userEvent.setup();
    const { sent } = await open(LIST);
    await user.click(await screen.findByRole('button', { name: 'New meeting series' }));
    const dialog = screen.getByRole('dialog');
    await within(dialog).findByLabelText('Short code');

    await user.click(within(dialog).getByRole('button', { name: 'Create series' }));

    expect(within(dialog).getByText('Write a title in English or in Arabic.')).toBeDefined();
    expect(within(dialog).getByText('Choose at least one company or person.')).toBeDefined();
    expect(sent(createMeetingSeriesRoute)).toEqual([]);
    expect(document.activeElement).toBe(within(dialog).getByLabelText('Title in English'));
    expect(await seriousViolations()).toEqual([]);
  });

  it('sends the companies and own people chosen', async () => {
    const user = userEvent.setup();
    const { sent } = await open(LIST);
    await user.click(await screen.findByRole('button', { name: 'New meeting series' }));
    const dialog = screen.getByRole('dialog');
    await user.type(await within(dialog).findByLabelText('Title in English'), 'Coordination');
    await user.type(within(dialog).getByLabelText('Short code'), 'crd');
    await user.type(within(dialog).getByLabelText('First meeting'), '2027-01-05');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Harbour Consult' }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'Mariam Haddad' }));

    await user.click(within(dialog).getByRole('button', { name: 'Create series' }));

    await waitFor(() => {
      expect(sent(createMeetingSeriesRoute)).toHaveLength(1);
    });
    const [options] = sent(createMeetingSeriesRoute);
    expect(options?.body).toMatchObject({
      code: 'CRD',
      recurrenceRrule: 'FREQ=WEEKLY',
      firstDate: '2027-01-05',
      invitees: [
        { userId: null },
        { organisationId: TEST_ORGANISATION_ID, userId: expect.any(String) as string },
      ],
    });
    expect(options?.idempotencyKey).toBeDefined();
  });

  it('puts a code already used beside the code', async () => {
    const user = userEvent.setup();
    await open(LIST, { commands: [refusal(409, 'CONFLICT', 'createMeetingSeries')] });
    await user.click(await screen.findByRole('button', { name: 'New meeting series' }));
    const dialog = screen.getByRole('dialog');
    await user.type(await within(dialog).findByLabelText('Title in English'), 'Coordination');
    await user.type(within(dialog).getByLabelText('Short code'), 'CRD');
    await user.type(within(dialog).getByLabelText('First meeting'), '2027-01-05');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Harbour Consult' }));

    await user.click(within(dialog).getByRole('button', { name: 'Create series' }));

    expect(
      await within(dialog).findByText('Your company already uses this code on this project.'),
    ).toBeDefined();
  });
});

describe('one meeting', () => {
  // The meeting of the fixture is on a written date, so the day it is read on is fixed too.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-05T06:00:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('offers only what the server says the caller may do', async () => {
    await open(ONE, { page: meetingPage({ actions: [] }) });

    await screen.findByRole('heading', { level: 1, name: 'Weekly progress meeting' });

    for (const label of ['Cancel meeting', 'Move', 'Issue agenda', 'End series', 'Add item']) {
      expect(buttons()).not.toContain(label);
    }
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText('A named person')).toBeDefined();
    expect(await seriousViolations()).toEqual([]);
  });

  it('cancels with a reason at the version it was read', async () => {
    const user = userEvent.setup();
    const { sent } = await open(ONE, { page: meetingPage({ actions: ['cancel'] }) });
    await user.click(await screen.findByRole('button', { name: 'Cancel meeting' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel meeting' }));
    expect(within(dialog).getByText('This is needed.')).toBeDefined();

    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Site closed');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel meeting' }));

    await waitFor(() => {
      expect(sent(cancelMeetingRoute)).toHaveLength(1);
    });
    expect(sent(cancelMeetingRoute)[0]).toMatchObject({
      ifMatch: 3,
      body: { reason: 'Site closed' },
    });
  });

  it('asks for a yes when the server says the new date is a day off', async () => {
    const user = userEvent.setup();
    const dayOff = new ApiError({
      code: 'VALIDATION_FAILED',
      status: 400,
      operation: 'rescheduleMeeting',
      requestId: 'req-test',
      message: 'Refused.',
      problem: {
        type: 'about:blank',
        title: 'Invalid',
        status: 400,
        code: 'VALIDATION_FAILED',
        requestId: 'req-test',
        errors: [{ path: 'body.acknowledgeNonWorkingDay', message: 'is needed' }],
      },
    });
    const { sent } = await open(ONE, {
      page: meetingPage({ actions: ['reschedule'] }),
      commands: [dayOff, 'ok'],
    });
    await user.click(await screen.findByRole('button', { name: 'Move' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Crane lift');
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));

    await user.click(
      await within(dialog).findByRole('checkbox', {
        name: 'Keep this date although it is a weekend or holiday',
      }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    const [first, second] = sent(rescheduleMeetingRoute);
    expect(first?.body).toMatchObject({ acknowledgeNonWorkingDay: false });
    expect(second?.body).toMatchObject({ acknowledgeNonWorkingDay: true, time: '10:00' });
    expect(second?.idempotencyKey).not.toBe(first?.idempotencyKey);
  });

  it('ends the series at the version of the series', async () => {
    const user = userEvent.setup();
    const { sent } = await open(ONE, { page: meetingPage({ actions: ['endSeries'] }) });
    await user.click(await screen.findByRole('button', { name: 'End series' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Phase done');
    await user.click(within(dialog).getByRole('button', { name: 'End series' }));

    await waitFor(() => {
      expect(sent(endMeetingSeriesRoute)).toHaveLength(1);
    });
    expect(sent(endMeetingSeriesRoute)[0]).toMatchObject({
      ifMatch: 7,
      params: { seriesId: meetingPage().seriesId },
    });
  });

  it('records the attendance that was chosen', async () => {
    const user = userEvent.setup();
    const { sent } = await open(ONE, {
      page: meetingPage({ status: 'in_progress', actions: ['recordAttendance'] }),
    });
    const save = await screen.findByRole('button', { name: 'Save attendance' });

    await user.selectOptions(screen.getByRole('combobox'), 'present');
    await user.click(save);

    await waitFor(() => {
      expect(sent(recordAttendanceRoute)).toHaveLength(1);
    });
    expect(sent(recordAttendanceRoute)[0]?.body).toEqual({
      entries: [{ attendeeId: meetingPage().attendees[0]?.id, attendance: 'present' }],
    });
  });

  it('saves attendance at the version on screen when the person first chose', async () => {
    const user = userEvent.setup();
    let server = meetingPage({ status: 'in_progress', actions: ['recordAttendance'] });
    const { sent, queryClient } = await open(ONE, { page: () => server });
    await user.selectOptions(await screen.findByRole('combobox'), 'present');

    // A colleague's change arrives before this person saves.
    server = { ...server, rowVersion: 4, venueText: 'Site cabin' };
    await queryClient.invalidateQueries();
    await screen.findByText('Site cabin');
    await user.click(screen.getByRole('button', { name: 'Save attendance' }));

    await waitFor(() => {
      expect(sent(recordAttendanceRoute)).toHaveLength(1);
    });
    expect(sent(recordAttendanceRoute)[0]?.ifMatch).toBe(3);
  });

  it('drops an overtaken choice, so the next one starts from what is there now', async () => {
    const user = userEvent.setup();
    let server = meetingPage({ status: 'in_progress', actions: ['recordAttendance'] });
    const stale = refusal(412, 'STALE_VERSION', 'recordAttendance');
    const { sent, queryClient } = await open(ONE, {
      page: () => server,
      commands: [stale, 'ok'],
    });
    await user.selectOptions(await screen.findByRole('combobox'), 'present');
    server = { ...server, rowVersion: 4, venueText: 'Site cabin' };
    await queryClient.invalidateQueries();
    await user.click(screen.getByRole('button', { name: 'Save attendance' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('choose again');
    await waitFor(() => {
      expect(screen.getByRole<HTMLSelectElement>('combobox').value).toBe('');
    });
    await user.selectOptions(screen.getByRole('combobox'), 'present');
    await user.click(screen.getByRole('button', { name: 'Save attendance' }));

    await waitFor(() => {
      expect(sent(recordAttendanceRoute)).toHaveLength(2);
    });
    expect(sent(recordAttendanceRoute)[1]?.ifMatch).toBe(4);
  });

  it('looks like a missing page when the server hides it', async () => {
    await open(ONE, { page: refusal(404, 'NOT_FOUND', 'getMeeting') });

    expect(await screen.findByRole('heading', { name: /not found/i })).toBeDefined();
  });
});
