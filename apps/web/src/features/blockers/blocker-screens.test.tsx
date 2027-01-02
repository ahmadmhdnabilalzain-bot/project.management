import {
  blockerChoicesRoute,
  blockerDetailSchema,
  blockerDirectorySchema,
  editBlockerRoute,
  listBlockersRoute,
  raiseBlockerRequestSchema,
  raiseBlockerRoute,
  acknowledgeBlockerRoute,
  redateBlockerRoute,
  resolveBlockerRoute,
  attachmentSchema,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within, act } from '@testing-library/react';
import { draftsChanged } from './offline/session';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import arabicBlockers from '../../locales/ar/blockers.json';
import arabicSite from '../../locales/ar/site.json';
import {
  ACTIVITY_ID,
  blocker,
  CONSULTANT_ID,
  directory,
  fakeBlockers,
  file,
  LEVEL_ID,
  type FakeBlockers,
} from '../../test/fake-blockers';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { OTHER_ORGANISATION_ID, TEST_ORGANISATION_ID } from '../../test/fake-ids';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/blockers`;
const RECORD = `${REGISTER}/${blocker().id}`;
const PERMISSIONS = ['blocker:view', 'blocker:create', 'attachment:add'];

async function open(
  path: string,
  server: FakeBlockers = {},
  {
    permissions = PERMISSIONS,
    language = 'en',
  }: { readonly permissions?: readonly string[]; readonly language?: 'en' | 'ar' } = {},
) {
  const fake = fakeBlockers(server);
  const app = await renderApp({ path, permissions, language, apiClient: fake.client });
  const sent = (route: RouteContract) =>
    fake.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

const heading = (name: RegExp | string) => screen.findByRole('heading', { level: 1, name });

describe('the fake server', () => {
  it('answers_as_the_contracts_say', () => {
    expect(() => blockerDetailSchema.parse(blocker())).not.toThrow();
    expect(() => blockerDirectorySchema.parse(directory())).not.toThrow();
    expect(() => attachmentSchema.parse(file())).not.toThrow();
  });
});

describe('the blocker register', () => {
  it('opens_on_the_open_ones_and_says_who_holds_up_whom_until_when', async () => {
    const { sent } = await open(REGISTER);

    const table = await screen.findByRole('table', { name: 'Blocker register' });
    const row = await within(table).findByRole('row', { name: /MT1-BLK-0001/ });
    expect(row).toHaveTextContent('Gulf Build holds up Cool Air MEP');
    expect(row).toHaveTextContent('Your company has to clear this');
    expect(row).toHaveTextContent('Tower A / Level 6');
    expect(row).toHaveTextContent('AR10 Gypsum ceilings');
    expect(row).toHaveTextContent('Overdue');
    expect(row).toHaveTextContent('No date yet');
    expect(sent(listBlockersRoute).at(-1)?.query).toMatchObject({ status: 'open' });
  });

  it('asks_the_server_for_what_the_filters_say', async () => {
    const user = userEvent.setup();
    const { sent } = await open(REGISTER);
    await screen.findByRole('row', { name: /MT1-BLK-0001/ });

    await user.selectOptions(screen.getByLabelText('Who has to act'), 'My company');
    await user.selectOptions(screen.getByLabelText('Trade'), 'MEP');
    await user.selectOptions(screen.getByLabelText('Place'), 'Tower A / Level 6');
    await user.click(screen.getByLabelText('Overdue only'));
    await user.selectOptions(screen.getByLabelText('Status'), 'Every status');

    await waitFor(() => {
      expect(sent(listBlockersRoute).at(-1)?.query).toMatchObject({
        role: 'blocking',
        discipline: 'MEP',
        locationId: LEVEL_ID,
        late: 'true',
        status: undefined,
      });
    });
  });

  it('offers_to_raise_only_to_who_may', async () => {
    await open(REGISTER, {
      directory: directory({ me: { ...directory().me, oversees: false, canRaise: false } }),
    });
    await screen.findByRole('row', { name: /MT1-BLK-0001/ });

    expect(screen.queryByRole('link', { name: 'Raise a blocker' })).not.toBeInTheDocument();
  });

  it('reads_in_arabic_with_no_key_or_code_left', async () => {
    await open(REGISTER, {}, { language: 'ar' });

    const table = await screen.findByRole('table', { name: 'سجل المعوقات' });
    const row = await within(table).findByRole('row', { name: /MT1-BLK-0001/ });
    expect(row).toHaveTextContent('الخليج للبناء يعيق التكييف البارد');
    expect(row).toHaveTextContent('فراغ السقف غير جاهز');
    expect(document.body.textContent).not.toMatch(/register\.|status\.|preceding_work|\bopen\b/);
  });
});

describe('one blocker', () => {
  it('tells_its_life_and_offers_exactly_what_the_server_lists', async () => {
    await open(RECORD);
    await heading('Ceiling void not ready');

    const actions = screen.getByRole('group', { name: 'What you can do' });
    expect(
      within(actions)
        .getAllByRole('button')
        .map((one) => one.textContent),
    ).toEqual(['We have seen this', 'Mark as cleared', 'Set a clear date']);
    expect(within(actions).queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.getByText('Gulf Build holds up Cool Air MEP')).toBeInTheDocument();
    expect(screen.getByText('by Cool Air MEP')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'AR10 Gypsum ceilings' })).toHaveAttribute(
      'href',
      expect.stringContaining(`activity=${ACTIVITY_ID}`),
    );
  });

  it('sends_on_the_version_shown_and_keeps_what_was_typed_when_another_was_first', async () => {
    const user = userEvent.setup();
    const records = [blocker()];
    const { sent } = await open(RECORD, {
      records,
      failOnce: { resolveBlocker: [refusal(409, 'STALE_VERSION', 'resolveBlocker')] },
      onRefusal: () => {
        records[0] = blocker({ rowVersion: 2, expectedClearDate: '2027-02-01' });
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Mark as cleared' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Note'), 'Ducts fixed');
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));

    expect(await within(dialog).findByText(/changed while you were writing/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Note')).toHaveValue('Ducts fixed');
    expect(sent(resolveBlockerRoute)[0]).toMatchObject({ ifMatch: 1 });

    await user.click(
      await within(dialog).findByRole('button', { name: 'Send on the newest version' }),
    );

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(sent(resolveBlockerRoute)[1]).toMatchObject({
      ifMatch: 2,
      body: { note: 'Ducts fixed' },
    });
  });

  it('sends_the_version_the_person_saw_even_if_the_page_was_read_again_behind_the_dialog', async () => {
    const user = userEvent.setup();
    const records = [blocker()];
    const { sent, queryClient } = await open(RECORD, { records });
    await user.click(await screen.findByRole('button', { name: 'Mark as cleared' }));
    records[0] = blocker({ rowVersion: 2 });
    await queryClient.invalidateQueries();
    await user.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(sent(resolveBlockerRoute)).toHaveLength(1);
    });
    expect(sent(resolveBlockerRoute)[0]).toMatchObject({ ifMatch: 1 });
  });

  it('keeps_the_text_of_a_step_that_was_taken_away_meanwhile', async () => {
    const user = userEvent.setup();
    const records = [blocker()];
    await open(RECORD, {
      records,
      failOnce: { resolveBlocker: [refusal(409, 'CONFLICT', 'resolveBlocker')] },
      onRefusal: () => {
        records[0] = blocker({ rowVersion: 2, status: 'resolved', actions: [] });
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Mark as cleared' }));
    await user.type(screen.getByLabelText('Note'), 'Ducts fixed');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText(/can no longer be done/)).toBeInTheDocument();
    expect(screen.getByLabelText('Note')).toHaveValue('Ducts fixed');
    expect(screen.getByRole('button', { name: /Send/ })).toBeDisabled();
  });

  it('says_in_plain_words_why_the_server_refused', async () => {
    const user = userEvent.setup();
    await open(RECORD, {
      failOnce: { resolveBlocker: [refusal(422, 'STAGE_GATE_CLOSED', 'resolveBlocker')] },
    });
    await user.click(await screen.findByRole('button', { name: 'Mark as cleared' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText('The change was not made')).toBeInTheDocument();
    expect(screen.getByRole('dialog').textContent).not.toContain('STAGE_GATE_CLOSED');
    expect(screen.getByRole('dialog').textContent).toMatch(/stage/i);
  });

  it('asks_no_clear_date_of_a_holder_who_may_not_set_one', async () => {
    const user = userEvent.setup();
    const { sent } = await open(RECORD, {
      records: [blocker({ actions: ['acknowledge', 'resolve'], expectedClearDate: '2099-02-01' })],
    });
    await user.click(await screen.findByRole('button', { name: 'We have seen this' }));

    expect(within(screen.getByRole('dialog')).queryByLabelText(/date/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(sent(acknowledgeBlockerRoute)).toHaveLength(1);
    });
    expect(JSON.stringify(sent(acknowledgeBlockerRoute))).not.toContain('expectedClearDate');
  });

  it('asks_for_what_a_step_needs_before_sending', async () => {
    const user = userEvent.setup();
    const { sent } = await open(RECORD);
    await user.click(await screen.findByRole('button', { name: 'Set a clear date' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(screen.getByText('Choose a date')).toBeInTheDocument();
    expect(sent(redateBlockerRoute)).toEqual([]);
  });

  it('lists_the_files_and_opens_one_by_a_signed_link', async () => {
    await open(RECORD, {
      files: [file(), file({ id: 'f2', filename: 'new.jpg', status: 'quarantined' })],
    });

    expect(await screen.findByRole('button', { name: 'Download void.jpg' })).toBeInTheDocument();
    expect(screen.getByText('Being checked')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download new.jpg' })).not.toBeInTheDocument();
  });

  it('says_who_added_each_file_and_when', async () => {
    const added = blocker({
      files: [{ attachmentId: file().id, byOrgId: CONSULTANT_ID }],
    });
    await open(RECORD, { records: [added], files: [file()] });

    const name = await screen.findByText('void.jpg');
    expect(name.parentElement).toHaveTextContent(/Gulf Design · .*2026/);
  });

  it.each(['closed', 'cancelled'] as const)('takes_no_new_file_once_%s', async (status) => {
    await open(RECORD, { records: [blocker({ status, actions: [] })] });

    expect(await screen.findByText(/no more files can be added/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument();
  });

  it('keeps_the_date_it_was_raised_apart_from_the_days_since', async () => {
    await open(RECORD);
    await heading('Ceiling void not ready');

    const since = screen.getByText('Since').nextElementSibling;
    expect(since?.querySelector('span.block')).toHaveTextContent(/^\d+ days$/);
  });

  it.each([
    ['2000-01-01', '2099-01-01', 'Date passed'],
    ['2099-02-01', '2099-01-01', 'Later than needed'],
  ])('marks_a_promise_of_%s_for_%s', async (expectedClearDate, neededBy, words) => {
    const promised = blocker({ expectedClearDate, neededBy });
    await open(RECORD, { records: [promised] });
    await heading('Ceiling void not ready');

    expect(screen.getByText(words)).toBeInTheDocument();
  });

  it('marks_a_passed_promise_in_the_register_in_arabic', async () => {
    const promised = blocker({ expectedClearDate: '2000-01-01' });
    await open(REGISTER, { records: [promised] }, { language: 'ar' });

    const table = await screen.findByRole('table', { name: 'سجل المعوقات' });
    expect(await within(table).findAllByText('فات الموعد')).not.toHaveLength(0);
  });

  it.each([
    [2, 'يومان'],
    [3, '3 أيام'],
    [11, '11 يوماً'],
  ])('counts_%i_days_in_the_arabic_plural', async (days, words) => {
    const createdAt = new Date(Date.now() - days * 86_400_000).toISOString();
    await open(RECORD, { records: [blocker({ createdAt })] }, { language: 'ar' });

    expect(await screen.findByText(words)).toBeInTheDocument();
  });

  it('names_an_earlier_holder_that_the_directory_does_not_list', async () => {
    const former = '0190c7a1-0000-7000-8000-00000000f001';
    const record = blocker({
      history: blocker().history.map((entry) => ({ ...entry, byOrgId: former })),
      companies: [{ organisationId: former, nameEn: 'Old Holder', nameAr: null }],
    });
    await open(RECORD, { records: [record] });

    expect(await screen.findByText('by Old Holder')).toBeInTheDocument();
  });

  it('offers_no_upload_without_the_permission', async () => {
    await open(RECORD, {}, { permissions: ['blocker:view'] });
    await screen.findByText('No files yet');

    expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument();
  });
});

describe('raising a blocker', () => {
  it.each([
    [404, 'NOT_FOUND'],
    [403, 'FORBIDDEN'],
  ])(
    'says_a_person_refused_with_%d_has_no_such_page_and_not_that_a_signal_is_missing',
    async (status, code) => {
      await open(`${REGISTER}/new`, {
        failOnce: { getBlockerChoices: [refusal(status, code, 'getBlockerChoices')] },
      });

      expect(await heading('Page not found')).toBeInTheDocument();
      expect(screen.queryByText(/needs a signal/)).not.toBeInTheDocument();
    },
  );

  it('says_why_there_is_no_form_when_the_choices_cannot_be_read', async () => {
    await open(`${REGISTER}/new`, {
      failOnce: { getBlockerChoices: [refusal(409, 'CONFLICT', 'getBlockerChoices')] },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(/needs a signal/);
    expect(screen.queryByRole('heading', { name: 'Page not found' })).not.toBeInTheDocument();
  });

  it('takes_the_form_away_when_the_right_to_raise_is_lost_while_it_is_open', async () => {
    const server: FakeBlockers = {};
    await open(`${REGISTER}/new`, server);
    await screen.findByLabelText('Title in English');

    server.failOnce = { getBlockerChoices: [refusal(404, 'NOT_FOUND', 'getBlockerChoices')] };
    act(() => {
      draftsChanged();
    });

    expect(await heading('Page not found')).toBeInTheDocument();
    expect(screen.queryByLabelText('Title in English')).not.toBeInTheDocument();
  });

  it('keeps_the_form_away_when_the_signal_is_lost_after_a_refusal', async () => {
    const server: FakeBlockers = {
      failOnce: { getBlockerChoices: [refusal(404, 'NOT_FOUND', 'getBlockerChoices')] },
    };
    const { sent } = await open(`${REGISTER}/new`, server);
    await heading('Page not found');

    server.failOnce = { getBlockerChoices: [new TypeError('Failed to fetch')] };
    act(() => {
      draftsChanged();
    });
    await waitFor(() => {
      expect(sent(blockerChoicesRoute)).toHaveLength(2);
    });

    expect(await heading('Page not found')).toBeInTheDocument();
    expect(screen.queryByLabelText('Title in English')).not.toBeInTheDocument();
  });

  it('brings_the_form_and_its_title_back_when_access_returns', async () => {
    await open(`${REGISTER}/new`, {
      failOnce: { getBlockerChoices: [refusal(404, 'NOT_FOUND', 'getBlockerChoices')] },
    });
    await heading('Page not found');

    act(() => {
      draftsChanged();
    });

    expect(await screen.findByLabelText('Title in English')).toBeInTheDocument();
    expect(document.title).not.toContain('Page not found');
  });

  it('asks_again_on_the_next_visit_after_a_refusal', async () => {
    const { router } = await open(`${REGISTER}/new`, {
      failOnce: { getBlockerChoices: [refusal(404, 'NOT_FOUND', 'getBlockerChoices')] },
    });
    await heading('Page not found');

    await act(() => router.navigate({ to: REGISTER }));
    await act(() => router.navigate({ to: `${REGISTER}/new` }));

    expect(await screen.findByLabelText('Title in English')).toBeInTheDocument();
  });

  it('asks_for_what_is_missing_and_sends_nothing', async () => {
    const user = userEvent.setup();
    const { sent } = await open(`${REGISTER}/new`);
    await user.click(await screen.findByRole('button', { name: 'Raise the blocker' }));

    expect(screen.getByText('Give a title in English or Arabic')).toBeInTheDocument();
    expect(screen.getByText('Choose a place or an activity')).toBeInTheDocument();
    expect(sent(raiseBlockerRoute)).toEqual([]);
  });

  it('sends_what_was_filled_in_and_opens_the_new_blocker', async () => {
    const user = userEvent.setup();
    const { sent, router } = await open(`${REGISTER}/new`);
    await user.type(await screen.findByLabelText('Title in English'), 'No power on level 6');
    await user.selectOptions(screen.getByLabelText(/^Reason/), 'Material');
    await user.selectOptions(screen.getByLabelText('Company holding it up'), OTHER_ORGANISATION_ID);
    await user.selectOptions(screen.getByLabelText('Place'), 'Tower A / Level 6');
    await user.type(screen.getByLabelText(/^Needed by/), '2099-01-01');
    await user.click(screen.getByRole('button', { name: 'Raise the blocker' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(RECORD);
    });
    // Taken to the record, so it is not announced again.
    await act(() => router.navigate({ to: `${REGISTER}/new` }));
    await screen.findByLabelText('Title in English');
    expect(screen.queryByText(/^Sent:/)).not.toBeInTheDocument();
    const [options] = sent(raiseBlockerRoute);
    const body = raiseBlockerRequestSchema.parse(options?.body);
    expect(body).toMatchObject({
      blockedOrgId: TEST_ORGANISATION_ID,
      blockingOrgId: OTHER_ORGANISATION_ID,
      reasonCategory: 'material',
      locationId: LEVEL_ID,
      neededBy: '2099-01-01',
      source: { kind: 'manual' },
    });
  });

  it('says_that_a_blocker_kept_without_a_signal_has_since_been_sent', async () => {
    const user = userEvent.setup();
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { sent, router } = await open(`${REGISTER}/new`);
    await user.type(await screen.findByLabelText('Title in English'), 'No power on level 6');
    await user.selectOptions(screen.getByLabelText(/^Reason/), 'Material');
    await user.selectOptions(screen.getByLabelText('Company holding it up'), OTHER_ORGANISATION_ID);
    await user.selectOptions(screen.getByLabelText('Place'), 'Tower A / Level 6');
    await user.type(screen.getByLabelText(/^Needed by/), '2099-01-01');
    await user.click(screen.getByRole('button', { name: 'Raise the blocker' }));
    expect(await screen.findByText('Waiting for a signal')).toBeInTheDocument();
    expect(screen.queryByText(/^Sent:/)).not.toBeInTheDocument();

    online.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    const notice = await screen.findByText(/^Sent:/);
    expect(notice).toHaveTextContent('Sent: No power on level 6');
    expect(notice.closest('[role="status"]')).not.toBeNull();
    expect(screen.getByRole('link', { name: 'Open it' })).toHaveAttribute('href', RECORD);
    expect(sent(raiseBlockerRoute)).toHaveLength(1);

    // Opened: there is nothing left to tell, also back on a page that lists what was sent.
    await user.click(screen.getByRole('link', { name: 'Open it' }));
    await waitFor(() => {
      expect(screen.queryByLabelText('Title in English')).not.toBeInTheDocument();
    });
    await act(() => router.navigate({ to: `${REGISTER}/new` }));
    await screen.findByLabelText('Title in English');
    expect(screen.queryByText(/^Sent:/)).not.toBeInTheDocument();
    online.mockRestore();
  });

  it('lets_only_an_overseeing_company_raise_for_another', async () => {
    await open(`${REGISTER}/new`, {
      directory: directory({ me: { ...directory().me, oversees: false } }),
    });

    expect(await screen.findByLabelText(/^Company that is held up/)).toBeDisabled();
  });
});

describe('editing a blocker', () => {
  const editable = () => blocker({ actions: ['edit'] });

  it('sends_only_what_was_changed_on_the_version_read', async () => {
    const user = userEvent.setup();
    const { sent } = await open(`${RECORD}/edit`, { records: [editable()] });
    await user.selectOptions(await screen.findByLabelText('Impact'), 'Work stopped');
    await user.clear(screen.getByLabelText('Workers standing idle'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(sent(editBlockerRoute)).toHaveLength(1);
    });
    expect(sent(editBlockerRoute)[0]).toMatchObject({
      ifMatch: 1,
      body: { impactLevel: 'stopped', crewIdleCount: null },
    });
    expect(Object.keys(sent(editBlockerRoute)[0]?.body as object)).toEqual([
      'impactLevel',
      'crewIdleCount',
    ]);
  });

  it('keeps_both_persons_changes_when_another_saved_first', async () => {
    const user = userEvent.setup();
    const records = [editable()];
    const { sent } = await open(`${RECORD}/edit`, {
      records,
      failOnce: { editBlocker: [refusal(409, 'STALE_VERSION', 'editBlocker')] },
      onRefusal: () => {
        records[0] = blocker({
          actions: ['edit'],
          rowVersion: 2,
          description: 'Two ducts are missing.',
          impactLevel: 'low',
        });
      },
    });
    await user.selectOptions(await screen.findByLabelText('Impact'), 'Work stopped');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText(/Both of you changed: Impact/)).toBeInTheDocument();
    expect(screen.getByLabelText('Description')).toHaveValue('Two ducts are missing.');
    expect(screen.getByLabelText('Impact')).toHaveValue('stopped');

    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(sent(editBlockerRoute)).toHaveLength(2);
    });
    expect(sent(editBlockerRoute)[1]).toMatchObject({
      ifMatch: 2,
      body: { impactLevel: 'stopped' },
    });
    expect(Object.keys(sent(editBlockerRoute)[1]?.body as object)).toEqual(['impactLevel']);
  });
});

describe('the arabic of these screens', () => {
  it('addresses_the_reader_in_the_plural_like_the_rest_of_the_app', () => {
    const words = JSON.stringify([arabicBlockers, arabicSite]);

    expect(
      words.match(
        /(?<=["،.] ?|ثم |أو )(اختر|اكتب|اذكر|حدّد|غيّر|تحقق|سجّل|راجع|أدخل|حاول|ضع)(?![\p{L}\p{M}])(?! (شخص|زميل))/gu,
      ),
    ).toBeNull();
  });
});
