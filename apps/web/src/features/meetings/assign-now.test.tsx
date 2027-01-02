import {
  assignActionNowRoute,
  getMeetingMinutesRoute,
  type MeetingMinutesResponse,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Language } from '../../i18n/resources';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_ORGANISATION_ID, TEST_PROJECT } from '../../test/fake-api';
import { fakeMeetings, meetingPage } from '../../test/fake-meetings';
import { renderApp } from '../../test/render-app';

const ONE = `/projects/${TEST_PROJECT.projectId}/meetings/${meetingPage().id}`;
const OWN = { nameEn: 'Gulf Build', nameAr: 'خليج للبناء' };

const page = meetingPage({
  status: 'in_progress',
  attendees: [
    {
      id: '0190c7a1-0000-7000-8000-00000000a202',
      organisationId: TEST_ORGANISATION_ID,
      userId: '0190c7a1-0000-7000-8000-000000000c02',
      roleLabel: null,
      attendance: 'present',
      organisationName: OWN,
      personName: 'Mariam Haddad',
      isCaller: true,
    },
  ],
});

const minutes = (changes: Partial<MeetingMinutesResponse> = {}): MeetingMinutesResponse => ({
  meetingId: page.id,
  draft: null,
  issued: null,
  carriedActions: [],
  actions: ['startDraft', 'assignNow'],
  ...changes,
});

const LINE = {
  itemKey: '0190c7a1-0000-7000-8000-00000000b001',
  kind: 'action' as const,
  textEn: 'Move the hoist',
  textAr: null,
  decidedByPartyClass: null,
  contractualFlag: false,
  visibility: 'attendees_and_tagged' as const,
  taggedOrganisationIds: [],
  hasCost: false,
  action: {
    organisationId: TEST_ORGANISATION_ID,
    userId: null,
    dueOn: '2027-01-20',
    checkOrganisationId: null,
    checkerUserId: null,
    checkOn: null,
  },
};

async function open({
  answer = minutes(),
  meeting = page,
  language = 'en' as Language,
}: {
  readonly answer?: MeetingMinutesResponse | Error;
  readonly meeting?: typeof page;
  readonly language?: Language;
} = {}) {
  const server = fakeMeetings({ page: meeting, minutes: answer });
  const app = await renderApp({
    path: ONE,
    language,
    permissions: ['meeting:view'],
    apiClient: server.client,
  });
  const sent = (route: RouteContract) =>
    server.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  await screen.findByRole('heading', { level: 1 });
  return { ...app, sent };
}

describe('assigning an action while the meeting runs', () => {
  it('lists what has been assigned and sends a new line', async () => {
    const draft = { rowVersion: 2, items: [LINE] };
    const { sent } = await open({ answer: minutes({ draft }) });
    const user = userEvent.setup();

    const card = await screen.findByRole('region', { name: 'Assigned in this meeting' });
    expect(card.textContent).toContain('Move the hoist');
    await waitFor(() => {
      expect(card.textContent).toContain('Gulf Build');
    });

    await user.click(within(card).getByRole('button', { name: 'Assign now' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Action in English/), 'Send the log');
    await user.selectOptions(within(dialog).getByLabelText(/Company/), TEST_ORGANISATION_ID);
    await user.selectOptions(within(dialog).getByLabelText(/Person/), 'Mariam Haddad');
    await user.type(within(dialog).getByLabelText(/Due/), '2099-03-01');
    expect(await seriousViolations()).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Assign now' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent(assignActionNowRoute)).toMatchObject([
      {
        body: {
          textEn: 'Send the log',
          textAr: null,
          action: {
            organisationId: TEST_ORGANISATION_ID,
            userId: '0190c7a1-0000-7000-8000-000000000c02',
            dueOn: '2099-03-01',
            checkOn: null,
          },
        },
      },
    ]);
  });

  it('asks for the words, the company and the day before sending anything', async () => {
    const { sent } = await open();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Assign now' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Assign now' }));

    expect(dialog.textContent).toContain('Write the action in English or Arabic.');
    expect(dialog.textContent).toContain('Choose the company.');
    expect(dialog.textContent).toContain('Choose the day it is due.');
    expect(sent(assignActionNowRoute)).toEqual([]);
  });

  it('is not shown to who may not, nor before the meeting opens', async () => {
    const reader = await open({ answer: minutes({ actions: [] }) });
    await waitFor(() => {
      expect(reader.sent(getMeetingMinutesRoute)).not.toEqual([]);
    });
    expect(screen.queryByRole('button', { name: 'Assign now' })).toBeNull();
    reader.unmount();

    const coming = await open({ meeting: meetingPage() });
    expect(coming.sent(getMeetingMinutesRoute)).toEqual([]);
  });

  it('says when what was assigned cannot be read', async () => {
    await open({ answer: refusal(500, 'INTERNAL', 'getMeetingMinutes') });

    expect(
      await screen.findByText('What was assigned could not be loaded', undefined, {
        timeout: 5000,
      }),
    ).toBeDefined();
  });

  it('reads in Arabic', async () => {
    await open({ language: 'ar' });

    expect(await screen.findByRole('button', { name: 'إسناد الآن' })).toBeDefined();
  });
});
