import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Language } from '../../i18n/resources';
import { seriousViolations } from '../../test/axe';
import { ApiError } from '../../api/errors';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import {
  actionDetail,
  action,
  CONTRACTOR_ID,
  fakeMinutes,
  issuedMinutes,
  MEETING_ID,
  minutesPageData,
  PERSON_ID,
  type FakeMinutes,
} from '../../test/fake-minutes';
import { renderApp } from '../../test/render-app';

const PROJECT = `/projects/${TEST_PROJECT.projectId}`;
const MINUTES = `${PROJECT}/meetings/${MEETING_ID}/minutes`;
const ONE_ISSUED = `${PROJECT}/minutes/${issuedMinutes().id}`;
const ONE_ACTION = `${PROJECT}/meeting-actions/${action().id}`;

async function open(path: string, server: FakeMinutes = {}, language: Language = 'en') {
  const minutes = fakeMinutes(server);
  const app = await renderApp({
    path,
    language,
    permissions: ['meeting:view', 'minutes:view', 'meeting_action:view'],
    apiClient: minutes.client,
  });
  const sent = (operationId: string) =>
    minutes.call.mock.calls
      .filter(([called]) => called.operationId === operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

describe('writing the minutes', () => {
  it('asks a company, and one of its people who attended, to act', async () => {
    const user = userEvent.setup();
    const { sent } = await open(MINUTES);

    await user.click(await screen.findByRole('button', { name: 'Add an action' }));
    await user.type(screen.getByRole('textbox', { name: /What was said/ }), 'Survey the embeds');
    await user.selectOptions(screen.getByRole('combobox', { name: /^Company/ }), CONTRACTOR_ID);
    await user.selectOptions(screen.getByRole('combobox', { name: /^Person/ }), PERSON_ID);
    await user.type(screen.getByLabelText(/^Done by/), '2027-01-12');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    await waitFor(() => {
      expect(sent('putMinutesDraft')).toHaveLength(1);
    });
    expect(sent('putMinutesDraft')[0]).toMatchObject({
      ifMatch: 2,
      body: {
        items: [
          {
            kind: 'action',
            textEn: 'Survey the embeds',
            action: {
              organisationId: CONTRACTOR_ID,
              userId: PERSON_ID,
              dueOn: '2027-01-12',
              checkOrganisationId: null,
              checkOn: null,
            },
          },
        ],
      },
    });
    expect(await seriousViolations()).toEqual([]);
  });

  it('says what is missing and sends nothing', async () => {
    const user = userEvent.setup();
    const { sent } = await open(MINUTES);

    await user.click(await screen.findByRole('button', { name: 'Add an action' }));
    await user.click(screen.getByRole('button', { name: 'Issue for comment' }));

    expect(await screen.findByRole('alert')).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent('putMinutesDraft')).toHaveLength(0);
  });

  it('says that a company without a login is carried by another', async () => {
    const user = userEvent.setup();
    await open(MINUTES);

    await user.click(await screen.findByRole('button', { name: 'Add an action' }));

    expect(screen.getByRole('option', { name: /Painting works/ }).textContent).not.toBe(
      'Painting works',
    );
  });

  it('shows the sentence of a refusal that names the item', async () => {
    const user = userEvent.setup();
    const refused = new ApiError({
      code: 'ACTION_OWNER_INVALID',
      status: 422,
      operation: 'putMinutesDraft',
      message: 'Refused with 422.',
      problem: {
        type: 'about:blank',
        title: 'Unprocessable Content',
        status: 422,
        code: 'ACTION_OWNER_INVALID',
        detail: 'Item 1: choose another company.',
        requestId: 'req-test',
      },
    });
    await open(MINUTES, { commands: [refused] });

    await user.click(await screen.findByRole('button', { name: 'Add a note' }));
    await user.type(screen.getByRole('textbox', { name: /What was said/ }), 'Progress');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    expect(await screen.findByText('Item 1: choose another company.')).toBeDefined();
  });

  it('is not offered to a company that does not run the series', async () => {
    await open(MINUTES, { page: minutesPageData({ draft: null, actions: [] }) });

    expect(await screen.findByText(/not issued yet/)).toBeDefined();
    expect(screen.queryByRole('button', { name: /Add/ })).toBeNull();
  });
});

describe('the latest minutes', () => {
  it('lead a company that was not invited to what it was given', async () => {
    const user = userEvent.setup();
    const { sent } = await open(`${PROJECT}/meetings`, { latest: issuedMinutes() });

    await user.click(await screen.findByRole('link', { name: 'Read the minutes' }));

    expect((await screen.findAllByText('Dina Karlsson', { exact: false })).length).toBeGreaterThan(
      0,
    );
    expect(sent('getMinutes')[0]?.params).toMatchObject({ minutesId: issuedMinutes().id });
    expect(await seriousViolations()).toEqual([]);
  });

  it('take no room when there are none', async () => {
    await open(`${PROJECT}/meetings`);

    await screen.findByRole('heading', { name: 'No meetings ahead' });
    expect(screen.queryByRole('link', { name: 'Read the minutes' })).toBeNull();
  });
});

describe('issued minutes', () => {
  it('name who got no copy and let the chair give it', async () => {
    const user = userEvent.setup();
    const { sent } = await open(ONE_ISSUED, {
      byId: issuedMinutes({
        withoutCopy: [
          {
            organisationId: CONTRACTOR_ID,
            organisationName: { nameEn: 'Late Joiner', nameAr: null },
            reason: 'suspended',
            mayGive: true,
          },
        ],
      }),
    });

    await user.click(await screen.findByRole('button', { name: 'Give the copy' }));

    await waitFor(() => {
      expect(sent('giveMinutesCopy')[0]?.body).toEqual({ organisationId: CONTRACTOR_ID });
    });
  });

  it('do not exist for a company that was given nothing', async () => {
    await open(ONE_ISSUED, { byId: refusal(404, 'NOT_FOUND', 'getMinutes') });

    expect(await screen.findByRole('heading', { name: /not found/i })).toBeDefined();
  });

  it('read in Arabic, with the page right to left', async () => {
    await open(ONE_ISSUED, {}, 'ar');

    expect((await screen.findAllByText('خليج للبناء', { exact: false })).length).toBeGreaterThan(0);
    expect(document.documentElement.dir).toBe('rtl');
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('the approval of issued minutes', () => {
  const STEP = { stepId: '0e4d1c6a-6f0b-4b8e-9a39-6f3b1c2d9a10', rowVersion: 2 };

  it('says that they are not approved yet, and offers nothing to whoever may not decide', async () => {
    await open(ONE_ISSUED);

    expect(await screen.findByText('Not approved yet.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Approve the minutes' })).toBeNull();
  });

  it('is decided on the open step, at the version that was read', async () => {
    const user = userEvent.setup();
    const { sent } = await open(ONE_ISSUED, { byId: issuedMinutes({ openStep: STEP }) });

    await user.click(await screen.findByRole('button', { name: 'Approve the minutes' }));

    await waitFor(() => {
      expect(sent('decideWorkflowStep')).toHaveLength(1);
    });
    expect(sent('decideWorkflowStep')[0]).toMatchObject({
      params: { stepId: STEP.stepId },
      ifMatch: 2,
      body: { outcome: 'approved' },
    });
    expect(await seriousViolations()).toEqual([]);
  });

  it('shows who approved and when', async () => {
    await open(ONE_ISSUED, {
      byId: issuedMinutes({
        status: 'approved',
        approval: { approvedAt: '2027-01-06T08:00:00.000Z', approvedByName: 'Rami Haddad' },
      }),
    });

    expect(await screen.findByText('Rami Haddad')).toBeVisible();
    expect(screen.getByText(/6 Jan 2027/)).toBeVisible();
    expect(screen.queryByText('Not approved yet.')).toBeNull();
  });
});

describe('the file of issued minutes', () => {
  it('is_asked_for_in_the_language_of_the_screen_and_saved_when_ready', async () => {
    const user = userEvent.setup();
    const saved = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const { sent } = await open(ONE_ISSUED);

    await user.click(await screen.findByRole('button', { name: 'Download PDF' }));

    await waitFor(() => {
      expect(saved).toHaveBeenCalledOnce();
    });
    expect(sent('createExport')[0]).toMatchObject({
      body: {
        dataset: 'meeting-minutes',
        format: 'pdf',
        locale: 'en',
        filters: { minutesId: issuedMinutes().id },
      },
    });
    saved.mockRestore();
  });

  it('says_so_when_the_file_could_not_be_made', async () => {
    const user = userEvent.setup();
    const { sent } = await open(ONE_ISSUED, { fileJob: 'failed' });

    await user.click(await screen.findByRole('button', { name: 'Download PDF' }));

    expect(await screen.findByText('The file could not be made. Try again.')).toBeVisible();
    expect(sent('downloadExport')).toHaveLength(0);
  });
});

describe('an action', () => {
  it('is reported done with words, and not without them', async () => {
    const user = userEvent.setup();
    const { sent } = await open(ONE_ACTION, {
      detail: actionDetail({ actions: ['reportDone'] }),
    });

    await user.click(await screen.findByRole('button', { name: 'Done' }));
    const dialog = await screen.findByRole('dialog');
    const send = () => within(dialog).getByRole('button', { name: 'Done' });
    await user.click(send());
    expect(sent('reportActionDone')).toHaveLength(0);

    await user.type(within(dialog).getByRole('textbox'), 'Surveyed L3 to L6');
    await user.click(send());

    await waitFor(() => {
      expect(sent('reportActionDone')[0]).toMatchObject({
        ifMatch: 1,
        body: { note: 'Surveyed L3 to L6' },
      });
    });
  });

  it('can be flagged as not done on the day it is checked', async () => {
    const user = userEvent.setup();
    const { sent } = await open(ONE_ACTION, { detail: actionDetail({ actions: ['flag'] }) });

    await user.click(await screen.findByRole('button', { name: /not done/i }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /not done/i }),
    );

    await waitFor(() => {
      expect(sent('flagAction')[0]?.body).toEqual({ note: null });
    });
  });

  it('leads to the minutes that asked for it', async () => {
    await open(ONE_ACTION);

    const link = await screen.findByRole('link', { name: /minutes/i });
    expect(link.getAttribute('href')).toBe(ONE_ISSUED);
    expect(await seriousViolations()).toEqual([]);
  });

  it('is marked when it is late and when it is flagged', async () => {
    await open(`${PROJECT}/meeting-actions`, {
      list: [action({ overdue: true, flagged: true })],
    });

    const link = await screen.findByRole('link', { name: /Survey the facade embeds/ });
    const row = link.closest('li');

    expect(row?.textContent).toContain('Late');
    expect(row?.textContent).toContain('Flagged as not done');
    expect(row?.textContent).toContain('ACT-MT1-HC-PRG-0001');
  });
});

const refused = (code: string, status: number, detail = 'Refused.') =>
  new ApiError({
    code,
    status,
    operation: 'putMinutesDraft',
    message: detail,
    problem: {
      type: 'about:blank',
      title: 'Refused',
      status,
      code,
      detail,
      requestId: 'req-test',
    },
  });

const addNote = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
  await user.click(await screen.findByRole('button', { name: 'Add a note' }));
  await user.type(screen.getByRole('textbox', { name: /What was said/ }), text);
};
const saveButton = () => screen.getByRole('button', { name: 'Save draft' });

describe('the draft while it is being saved or issued', () => {
  it('keeps what is typed on the version the save left when the issue is refused', async () => {
    const user = userEvent.setup();
    const { sent } = await open(MINUTES, { commands: ['ok', refused('MINUTES_INVALID', 422)] });
    await addNote(user, 'Progress');

    await user.click(screen.getByRole('button', { name: 'Issue for comment' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Issue for comment' }));
    await waitFor(() => {
      expect(sent('issueMinutes')).toHaveLength(1);
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    await user.click(saveButton());

    await waitFor(() => {
      expect(sent('putMinutesDraft')).toHaveLength(2);
    });
    // The fake server answers the save with version 3.
    expect(sent('putMinutesDraft')[1]).toMatchObject({ ifMatch: 3 });
  });

  it('does not throw away what is typed while a save is on its way', async () => {
    const user = userEvent.setup();
    let answer = (): void => undefined;
    const slow = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const { sent } = await open(MINUTES, { commands: [slow] });
    await addNote(user, 'Progress');
    await user.click(saveButton());

    await user.type(screen.getByRole('textbox', { name: /What was said/ }), ' on level 3');
    answer();

    await waitFor(() => {
      expect(saveButton().getAttribute('aria-busy')).not.toBe('true');
    });
    expect(screen.getByRole('textbox', { name: /What was said/ })).toHaveProperty(
      'value',
      'Progress on level 3',
    );
    await user.click(saveButton());
    await waitFor(() => {
      expect(sent('putMinutesDraft')).toHaveLength(2);
    });
    expect(sent('putMinutesDraft')[1]).toMatchObject({
      ifMatch: 3,
      body: { items: [{ textEn: 'Progress on level 3' }] },
    });
  });

  it('saves over the version that was typed on, not over a newer one read since', async () => {
    const user = userEvent.setup();
    const page = minutesPageData();
    const { sent, queryClient } = await open(MINUTES, { page });
    await addNote(user, 'Progress');

    if (page.draft) page.draft.rowVersion = 7;
    await queryClient.invalidateQueries();
    await user.click(saveButton());

    await waitFor(() => {
      expect(sent('putMinutesDraft')).toHaveLength(1);
    });
    expect(sent('putMinutesDraft')[0]).toMatchObject({ ifMatch: 2 });
  });

  it('offers no second save once a colleague has saved over it', async () => {
    const user = userEvent.setup();
    await open(MINUTES, { commands: [refused('STALE_VERSION', 409)] });
    await addNote(user, 'Progress');

    await user.click(saveButton());

    await waitFor(() => {
      expect(saveButton()).toHaveProperty('disabled', true);
    });
  });

  it('asks before the page is left with something unsaved', async () => {
    const user = userEvent.setup();
    const { router } = await open(MINUTES);
    await addNote(user, 'Progress');

    await user.click(screen.getByRole('link', { name: 'All meeting actions' }));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Keep/ }));
    expect(router.state.location.pathname).toBe(MINUTES);
    expect(screen.getByRole('textbox', { name: /What was said/ })).toHaveProperty(
      'value',
      'Progress',
    );
  });

  it('says a refusal in Arabic on an Arabic page, with the number of the item', async () => {
    const user = userEvent.setup();
    const english = 'Item 2: choose another company.';
    await open(MINUTES, { commands: [refused('ACTION_OWNER_INVALID', 422, english)] }, 'ar');
    await user.click(await screen.findByRole('button', { name: 'إضافة ملاحظة' }));
    await user.type(screen.getByRole('textbox', { name: /ما قيل/ }), 'تقدم');

    await user.click(screen.getByRole('button', { name: 'حفظ المسودة' }));

    expect(await screen.findByText(/اختر شركة أخرى/)).toBeDefined();
    expect(screen.queryByText(english)).toBeNull();
  });

  it('keeps the Arabic of an item written in both languages', async () => {
    const user = userEvent.setup();
    const page = minutesPageData();
    if (page.draft) {
      page.draft.items = [
        {
          itemKey: 'c3f0a8de-2c1b-4d5e-9a77-0d3f5b1e2a90',
          kind: 'note',
          textEn: 'Access is closed',
          textAr: 'المدخل مغلق',
          decidedByPartyClass: null,
          contractualFlag: false,
          visibility: 'attendees_and_tagged',
          taggedOrganisationIds: [],
          hasCost: false,
          action: null,
        },
      ];
    }
    const { sent } = await open(MINUTES, { page });

    await user.type(
      await screen.findByRole('textbox', { name: /What was said \(English\)/ }),
      ' today',
    );
    await user.click(saveButton());

    await waitFor(() => {
      expect(sent('putMinutesDraft')).toHaveLength(1);
    });
    expect(sent('putMinutesDraft')[0]).toMatchObject({
      body: { items: [{ textEn: 'Access is closed today', textAr: 'المدخل مغلق' }] },
    });
  });
});

describe('the files of an action', () => {
  const file = (status: 'clean' | 'infected') => ({
    id: 'b7a1f3d2-9c4e-4f10-8a6b-5d2e7c9f1a34',
    filename: 'evidence.pdf',
    contentType: 'application/pdf',
    projectId: TEST_PROJECT.projectId,
    recordType: 'meeting_action',
    recordId: action().id,
    sizeBytes: 1000,
    status,
    refusalReason: null,
    createdAt: '2027-01-12T09:00:00.000Z',
  });

  it('says that a refused file is refused, not that it is being checked', async () => {
    await open(ONE_ACTION, { files: [file('infected')] });

    expect(await screen.findByText('Refused: unsafe')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
  });

  it('offers to add one only to who may report the action', async () => {
    await open(ONE_ACTION, { detail: { ...actionDetail(), actions: ['flag'] } });
    await screen.findByText('No files');
    expect(screen.queryByLabelText('Add a file')).toBeNull();
  });

  it('offers to add one to who may report it', async () => {
    await open(ONE_ACTION, { detail: { ...actionDetail(), actions: ['reportDone'] } });
    expect(await screen.findByLabelText('Add a file')).toBeDefined();
  });
});

describe('a role that may not read the latest minutes', () => {
  it('is shown no error about them', async () => {
    const { sent } = await open(`${PROJECT}/meetings`, { latest: refused('FORBIDDEN', 403) });

    await waitFor(() => {
      expect(sent('getLatestMinutes')).toHaveLength(1);
    });
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
