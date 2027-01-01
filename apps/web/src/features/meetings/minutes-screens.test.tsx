import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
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
