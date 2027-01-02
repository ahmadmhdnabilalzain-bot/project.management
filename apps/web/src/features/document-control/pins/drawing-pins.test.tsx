import { createPinRoute, listBlockersRoute, placePinRoute, removePinRoute } from '@pm/contracts';
import { onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PHONE_QUERY } from '../../../components/ui';
import { refusal, TEST_ORGANISATION_ID, TEST_PROJECT } from '../../../test/fake-api';
import { blocker } from '../../../test/fake-blockers';
import { detail, revision, SUPERSEDED } from '../../../test/fake-drawings';
import { fakePins, pin, type FakePins } from '../../../test/fake-pins';
import { renderApp } from '../../../test/render-app';

const openSheet = vi.hoisted(() => vi.fn());
vi.mock('../sheet-renderer', () => ({ openSheet }));
const drawn = { width: 1000, height: 700, isSharp: true };

beforeEach(() => {
  openSheet.mockReset();
  openSheet.mockImplementation(() =>
    Promise.resolve({
      pageCount: 2,
      render: () => ({ done: Promise.resolve(drawn), cancel: () => undefined }),
      destroy: () => undefined,
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const base = `/projects/${TEST_PROJECT.projectId}/document-control/drawings/${detail().id}`;
const ALL = [
  'drawing:view',
  'drawing_pin:view',
  'drawing_pin:create',
  'drawing_pin:edit',
  'blocker:view',
];
const READER = ['drawing:view', 'drawing_pin:view', 'blocker:view'];

interface Opened {
  readonly path?: string;
  readonly permissions?: readonly string[];
  readonly language?: 'en' | 'ar';
}

async function open(
  server: FakePins = {},
  { path = base, permissions = ALL, language = 'en' }: Opened = {},
) {
  const fake = fakePins(server);
  await renderApp({ path, apiClient: fake.client, permissions, language });
  const sent = (operationId: string) =>
    fake.call.mock.calls.filter(([route]) => route.operationId === operationId);
  return { server, sent, user: userEvent.setup() };
}

const marker = (reference = 'MT1-BLK-0001') =>
  screen.findByRole('button', { name: new RegExp(`^Pin on ${reference}`) });
const sheet = () => screen.getByRole('region', { name: /^Sheet of/ });

/** The surface that takes a tap, given a size: the test DOM has none. */
function surface() {
  const element = screen.getByTestId('pin-placing');
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 200));
  return element;
}

async function chooseBlocker(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Add a pin' }));
  await user.selectOptions(await screen.findByLabelText('Blocker'), blocker().id);
  await user.click(screen.getByRole('button', { name: 'Choose its place' }));
}

describe('pins on a drawing', () => {
  it('shows_each_pin_at_its_place_named_by_its_record', async () => {
    await open({ pins: [pin({ status: 'needs_review' })] });

    const found = await marker();

    expect(found).toHaveAccessibleName(
      'Pin on MT1-BLK-0001: Ceiling void not ready. Check the place',
    );
    expect(found.style.insetInlineStart).toBe('20%');
    expect(found.style.insetBlockStart).toBe('30%');
  });

  it('opens_the_record_of_a_pin', async () => {
    const { user } = await open();

    await user.click(await marker());

    const link = screen.getByRole('link', { name: 'Open the blocker' });
    expect(link).toHaveAttribute(
      'href',
      `/projects/${TEST_PROJECT.projectId}/blockers/${blocker().id}`,
    );
  });

  it('places_a_pin_by_pointer_only_after_it_is_saved', async () => {
    const { user, sent } = await open({ pins: [] });
    await chooseBlocker(user);

    await user.pointer({
      keys: '[MouseLeft]',
      target: surface(),
      coords: { clientX: 100, clientY: 100 },
    });
    expect(sent(createPinRoute.operationId)).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Save the pin' }));

    await waitFor(() => {
      expect(sent(createPinRoute.operationId)).toHaveLength(1);
    });
    const [, options] = sent(createPinRoute.operationId)[0] ?? [];
    expect(options?.body).toEqual({
      revisionId: detail().currentRevision?.id,
      page: 1,
      x: 0.25,
      y: 0.5,
      recordType: 'blocker',
      recordId: blocker().id,
    });
    expect(options?.idempotencyKey).toEqual(expect.any(String));
    expect(await marker()).toBeVisible();
  });

  it('places_a_pin_by_keyboard_from_the_middle_of_the_view', async () => {
    const { user, sent } = await open({ pins: [] });
    await chooseBlocker(user);
    await waitFor(() => {
      expect(sheet()).toHaveFocus();
    });

    await user.keyboard('{Enter}{Shift>}{ArrowRight}{/Shift}{ArrowDown}{Enter}');

    await waitFor(() => {
      expect(sent(createPinRoute.operationId)).toHaveLength(1);
    });
    const [, options] = sent(createPinRoute.operationId)[0] ?? [];
    expect(options?.body).toMatchObject({ x: 0.52, y: 0.5025 });
  });

  it('leaves_placing_by_escape', async () => {
    const { user, sent } = await open({ pins: [] });
    await chooseBlocker(user);
    await waitFor(() => {
      expect(sheet()).toHaveFocus();
    });

    await user.keyboard('{Enter}{Escape}');

    expect(screen.queryByTestId('pin-placing')).not.toBeInTheDocument();
    expect(sent(createPinRoute.operationId)).toHaveLength(0);
  });

  it('moves_a_pin_on_the_version_that_was_read', async () => {
    const { user, sent } = await open();
    await user.click(await marker());
    await user.click(screen.getByRole('button', { name: 'Move' }));

    await user.pointer({
      keys: '[MouseLeft]',
      target: surface(),
      coords: { clientX: 200, clientY: 50 },
    });
    await user.click(screen.getByRole('button', { name: 'Save the pin' }));

    await waitFor(() => {
      expect(sent(placePinRoute.operationId)).toHaveLength(1);
    });
    const [, options] = sent(placePinRoute.operationId)[0] ?? [];
    expect(options).toMatchObject({
      body: { page: 1, x: 0.5, y: 0.25 },
      params: { pinId: pin().id },
      ifMatch: 3,
    });
  });

  it('confirms_the_place_a_new_revision_could_not_be_sure_of', async () => {
    const { user, sent } = await open({ pins: [pin({ status: 'needs_review' })] });
    await user.click(await marker());

    await user.click(screen.getByRole('button', { name: 'The place is right' }));

    await waitFor(() => {
      expect(sent(placePinRoute.operationId)).toHaveLength(1);
    });
    const [, options] = sent(placePinRoute.operationId)[0] ?? [];
    expect(options?.body).toEqual({ revisionId: pin().revisionId, page: 1, x: 0.2, y: 0.3 });
  });

  it('removes_a_pin_after_asking', async () => {
    const { user, sent } = await open();
    await user.click(await marker());
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove this pin?' });
    expect(sent(removePinRoute.operationId)).toHaveLength(0);

    await user.click(within(dialog).getByRole('button', { name: 'Remove the pin' }));

    await waitFor(() => {
      expect(sent(removePinRoute.operationId)).toHaveLength(1);
    });
    expect(sent(removePinRoute.operationId)[0]?.[1]).toMatchObject({ ifMatch: 3 });
  });

  it('says_why_a_pin_was_not_saved_and_keeps_the_place', async () => {
    const { user } = await open({
      pins: [],
      changeFailure: refusal(422, 'PIN_ALREADY_PLACED', createPinRoute.operationId),
    });
    await chooseBlocker(user);
    await waitFor(() => {
      expect(sheet()).toHaveFocus();
    });

    await user.keyboard('{Enter}{Enter}');

    expect(await screen.findByText('This record is already pinned on this drawing.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save the pin' })).toBeEnabled();
  });

  it('offers_only_blockers_of_my_company_that_have_no_pin_yet', async () => {
    const other = '0190c7a1-0000-7000-8000-0000000fffff';
    const mine = blocker({
      id: '0190c7a1-0000-7000-8000-00000000b002',
      ref: 'MT1-BLK-0002',
      blockingOrgId: TEST_ORGANISATION_ID,
    });
    const theirs = blocker({
      id: '0190c7a1-0000-7000-8000-00000000b003',
      ref: 'MT1-BLK-0003',
      ownerOrgId: other,
      blockedOrgId: other,
      blockingOrgId: other,
    });
    const { user } = await open({ blockers: [blocker(), mine, theirs] });

    await user.click(await screen.findByRole('button', { name: 'Add a pin' }));

    const options = within(await screen.findByLabelText('Blocker')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      'Choose a blocker',
      'MT1-BLK-0002 · Ceiling void not ready',
    ]);
  });

  it('gives_a_reader_the_pins_and_no_way_to_change_them', async () => {
    const { user } = await open({ pins: [pin({ mayChange: false })] }, { permissions: READER });

    await user.click(await marker());

    expect(screen.getByRole('link', { name: 'Open the blocker' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Add a pin' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
  });

  it('offers_no_new_pin_where_the_role_does_not_reach_the_drawing', async () => {
    await open({ mayAdd: false, pins: [pin({ mayChange: false })] });

    expect(await marker()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a pin' })).not.toBeInTheDocument();
  });

  it('takes_no_new_pin_on_a_revision_that_was_replaced', async () => {
    const { user } = await open(
      { pins: [pin({ revisionId: SUPERSEDED.id })] },
      { path: `${base}?rev=${SUPERSEDED.id}` },
    );

    await user.click(await marker());

    expect(screen.queryByRole('button', { name: 'Add a pin' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move' })).not.toBeInTheDocument();
  });

  // The server refuses each of these; the screen does not offer what it would refuse.
  it.each([
    ['a_void_drawing', detail({ status: 'void' })],
    ['a_revision_that_is_not_the_current_one', detail({ currentRevision: null })],
  ])('offers_no_change_on_%s', async (_case, shown) => {
    const { user } = await open({ detail: shown });

    await user.click(await marker());

    expect(await screen.findByRole('link', { name: 'Open the blocker' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a pin' })).not.toBeInTheDocument();
  });

  // A pin stands only on a published revision, so one that never was has none to speak of.
  it.each(['wip', 'shared'] as const)(
    'says_nothing_of_pins_on_a_%s_revision',
    async (container) => {
      const fake = fakePins({ detail: detail({ revisions: [revision({ container })] }) });
      await renderApp({ path: base, apiClient: fake.client, permissions: ALL });

      expect(await screen.findByRole('heading', { name: 'Revisions' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Pins' })).not.toBeInTheDocument();
    },
  );

  it('shows_the_pins_of_closed_blockers_only_when_asked', async () => {
    const closed = pin({ record: { ...pin().record, closed: true } });
    const { user } = await open({ pins: [closed] });
    expect(await screen.findByText('No open pins on this drawing.')).toBeVisible();

    await user.click(screen.getByRole('checkbox', { name: 'Show closed ones too' }));

    expect(await marker()).toHaveAccessibleName(/Closed$/);
  });

  it('asks_nothing_of_pins_without_the_right_to_see_them', async () => {
    const fake = fakePins();
    await renderApp({ path: base, apiClient: fake.client, permissions: ['drawing:view'] });
    await screen.findByText('Page 1 of 2');

    expect(screen.queryByRole('heading', { name: 'Pins' })).not.toBeInTheDocument();
    expect(fake.call.mock.calls.map(([route]) => route.operationId)).not.toContain('listSheetPins');
  });

  // A place is a point of one sheet: it must never be saved against another.
  it('forgets_a_place_chosen_on_another_revision', async () => {
    const { user } = await open({ pins: [] });
    await chooseBlocker(user);
    await user.pointer({
      keys: '[MouseLeft]',
      target: surface(),
      coords: { clientX: 100, clientY: 100 },
    });

    await user.click(screen.getByRole('link', { name: new RegExp(SUPERSEDED.code) }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Save the pin' })).not.toBeInTheDocument();
    });
    expect(screen.queryByTestId('pin-draft')).not.toBeInTheDocument();
  });

  it('stops_moving_a_pin_that_is_gone', async () => {
    const { user, server } = await open();
    await user.click(await marker());
    await user.click(screen.getByRole('button', { name: 'Move' }));

    server.pins = [];
    await user.click(screen.getByRole('checkbox', { name: 'Show closed ones too' }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Save the pin' })).not.toBeInTheDocument();
    });
    expect(screen.queryByTestId('pin-placing')).not.toBeInTheDocument();
  });

  it('says_why_a_move_failed_also_when_the_pin_is_gone', async () => {
    const { user, server } = await open();
    await user.click(await marker());
    await user.click(screen.getByRole('button', { name: 'Move' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: surface(),
      coords: { clientX: 200, clientY: 50 },
    });

    server.pins = [];
    server.changeFailure = refusal(404, 'NOT_FOUND', placePinRoute.operationId);
    await user.click(screen.getByRole('button', { name: 'Save the pin' }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Save the pin' })).not.toBeInTheDocument();
    });
    expect(screen.getByText('The pin was not saved')).toBeVisible();
  });

  it('keeps_the_place_when_enter_is_pressed_on_a_marker_while_placing', async () => {
    const other = {
      ...pin().record,
      id: '0190c7a1-0000-7000-8000-00000000b009',
      reference: 'MT1-BLK-0009',
    };
    const { user } = await open({ pins: [pin({ record: other })] });
    const standing = await marker('MT1-BLK-0009');
    await chooseBlocker(user);
    await user.pointer({
      keys: '[MouseLeft]',
      target: surface(),
      coords: { clientX: 100, clientY: 100 },
    });

    standing.focus();
    await user.keyboard('{Enter}');

    expect(screen.getByTestId('pin-draft')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save the pin' })).toBeEnabled();
    expect(standing).toHaveAttribute('tabindex', '-1');
  });

  it('announces_a_saved_pin_and_gives_the_sheet_the_keys', async () => {
    const { user } = await open({ pins: [] });
    await chooseBlocker(user);
    await user.pointer({
      keys: '[MouseLeft]',
      target: surface(),
      coords: { clientX: 100, clientY: 100 },
    });

    await user.click(screen.getByRole('button', { name: 'Save the pin' }));

    expect(await screen.findByText('The pin was saved.')).toHaveAttribute('role', 'status');
    await waitFor(() => {
      expect(sheet()).toHaveFocus();
    });
  });

  it('announces_a_removed_pin_and_gives_the_sheet_the_keys', async () => {
    const { user } = await open();
    await user.click(await marker());
    await user.click(screen.getByRole('button', { name: 'Remove' }));

    await user.click(screen.getByRole('button', { name: 'Remove the pin' }));

    expect(await screen.findByText('The pin was removed.')).toHaveAttribute('role', 'status');
    await waitFor(() => {
      expect(sheet()).toHaveFocus();
    });
  });

  it('offers_no_move_or_remove_of_a_pin_another_company_placed', async () => {
    const { user } = await open({ pins: [pin({ mayChange: false })] });

    await user.click(await marker());

    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
  });

  it('says_what_failed_only_on_the_sheet_it_failed_on', async () => {
    const { user, server } = await open();
    await user.click(await marker());
    await user.click(screen.getByRole('button', { name: 'Move' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: surface(),
      coords: { clientX: 200, clientY: 50 },
    });
    server.changeFailure = refusal(404, 'NOT_FOUND', placePinRoute.operationId);
    await user.click(screen.getByRole('button', { name: 'Save the pin' }));
    expect(await screen.findByText('The pin was not saved')).toBeVisible();

    await user.click(screen.getByRole('link', { name: new RegExp(SUPERSEDED.code) }));

    await waitFor(() => {
      expect(screen.queryByText('The pin was not saved')).not.toBeInTheDocument();
    });
  });

  // The address names the revision, so the sheet stays on screen when a newer one replaces it.
  it('takes_save_away_when_the_revision_is_replaced_while_placing', async () => {
    const shown = revision();
    const { user, server, sent } = await open({ pins: [] }, { path: `${base}?rev=${shown.id}` });
    await chooseBlocker(user);
    await user.pointer({
      keys: '[MouseLeft]',
      target: surface(),
      coords: { clientX: 100, clientY: 100 },
    });

    server.detail = detail({
      currentRevision: null,
      revisions: [revision({ container: 'archived', archiveReason: 'superseded' }), SUPERSEDED],
    });
    act(() => {
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
    });

    expect(
      await screen.findByText(
        'This revision was replaced or the drawing withdrawn, so the pin cannot be saved here.',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Save the pin' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('pin-placing')).not.toBeInTheDocument();
    expect(screen.queryByTestId('pin-draft')).not.toBeInTheDocument();
    sheet().focus();
    await user.keyboard('{Enter}');
    expect(sent(createPinRoute.operationId)).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(/cannot be saved here/)).not.toBeInTheDocument();
  });

  it('speaks_arabic', async () => {
    await open({}, { language: 'ar' });

    expect(await screen.findByRole('heading', { name: 'الدبابيس' })).toBeVisible();
    expect(
      await screen.findByRole('button', { name: /^دبوس على MT1-BLK-0001: فراغ السقف غير جاهز/ }),
    ).toBeVisible();
  });

  // The same request again is a retry; the same words after a success are a new request.
  it('sends_a_new_key_for_a_pin_made_again_at_the_same_place', async () => {
    const { user, sent } = await open({ pins: [] });
    const make = async () => {
      await chooseBlocker(user);
      await user.pointer({
        keys: '[MouseLeft]',
        target: surface(),
        coords: { clientX: 100, clientY: 100 },
      });
      await user.click(screen.getByRole('button', { name: 'Save the pin' }));
    };
    await make();
    await user.click(await marker());
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.click(screen.getByRole('button', { name: 'Remove the pin' }));
    await screen.findByText('The pin was removed.');

    await make();

    await waitFor(() => {
      expect(sent(createPinRoute.operationId)).toHaveLength(2);
    });
    const [first, second] = sent(createPinRoute.operationId).map(
      ([, options]) => options?.idempotencyKey,
    );
    expect(second).not.toBe(first);
  });

  it('keeps_the_key_when_a_pin_that_failed_is_sent_again', async () => {
    const { user, sent } = await open({
      pins: [],
      changeFailure: new Error('The line was lost.'),
    });
    await chooseBlocker(user);
    await waitFor(() => {
      expect(sheet()).toHaveFocus();
    });
    await user.keyboard('{Enter}{Enter}');
    await screen.findByText('The pin was not saved');

    await user.click(screen.getByRole('button', { name: 'Save the pin' }));

    await waitFor(() => {
      expect(sent(createPinRoute.operationId)).toHaveLength(2);
    });
    const [first, second] = sent(createPinRoute.operationId).map(
      ([, options]) => options?.idempotencyKey,
    );
    expect(second).toBe(first);
  });

  it('opens_the_page_of_a_pin_chosen_before_a_phone_showed_the_sheet', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === PHONE_QUERY,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const { user } = await open({ pins: [pin({ page: 2 })] });
    const list = await screen.findByRole('region', { name: 'Pins' });
    expect(screen.queryByRole('region', { name: /^Sheet of/ })).not.toBeInTheDocument();

    await user.click(await within(list).findByRole('button', { name: /MT1-BLK-0001/ }));

    expect(await screen.findByText('Page 2 of 2, zoom 100%')).toBeInTheDocument();
    expect(await marker()).toBeVisible();
  });

  it('does_not_let_the_list_throw_away_a_place_being_chosen', async () => {
    const other = {
      ...pin().record,
      id: '0190c7a1-0000-7000-8000-00000000b009',
      reference: 'MT1-BLK-0009',
    };
    const { user } = await open({ pins: [pin({ record: other })] });
    const list = await screen.findByRole('region', { name: 'Pins' });
    await chooseBlocker(user);

    expect(within(list).getByRole('button', { name: /MT1-BLK-0009/ })).toBeDisabled();
  });

  it('asks_for_the_keys_of_one_sheet_only', async () => {
    const other = { ...pin().record, id: '0190c7a1-0000-7000-8000-00000000b009' };
    const { user } = await open({ pins: [pin({ record: other })] });
    await chooseBlocker(user);
    await waitFor(() => {
      expect(sheet()).toHaveFocus();
    });

    await user.click(screen.getByRole('link', { name: new RegExp(SUPERSEDED.code) }));
    await waitFor(() => {
      expect(sheet()).toHaveAccessibleName(new RegExp(SUPERSEDED.code));
    });
    await marker();

    expect(sheet()).not.toHaveFocus();
  });

  // Somebody else moved it: a save made on what is shown now would silently undo theirs.
  it('stops_a_move_of_a_pin_that_somebody_else_changed', async () => {
    const { user, server, sent } = await open();
    await user.click(await marker());
    await user.click(screen.getByRole('button', { name: 'Move' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: surface(),
      coords: { clientX: 200, clientY: 50 },
    });

    server.pins = [pin({ x: 0.9, rowVersion: 7 })];
    await user.click(screen.getByRole('checkbox', { name: 'Show closed ones too' }));

    expect(await screen.findByText(/Somebody else changed this pin/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Save the pin' })).not.toBeInTheDocument();
    sheet().focus();
    await user.keyboard('{Enter}');
    expect(sent(placePinRoute.operationId)).toHaveLength(0);
  });

  it('offers_no_new_pin_while_one_is_being_moved', async () => {
    const { user } = await open();
    await user.click(await marker());

    await user.click(screen.getByRole('button', { name: 'Move' }));

    expect(screen.queryByRole('button', { name: 'Add a pin' })).not.toBeInTheDocument();
  });

  // The sheet was dragged and brought back: that is not a tap on a place.
  it('takes_no_place_from_a_drag_that_ends_where_it_began', async () => {
    const { user } = await open({ pins: [] });
    await chooseBlocker(user);
    const target = surface();

    fireEvent.pointerDown(target, { clientX: 100, clientY: 100 });
    fireEvent.pointerMove(document.body, { clientX: 300, clientY: 100 });
    fireEvent.pointerMove(target, { clientX: 100, clientY: 100 });
    fireEvent.pointerUp(target, { clientX: 100, clientY: 100 });
    fireEvent.click(target, { clientX: 100, clientY: 100 });

    expect(screen.queryByTestId('pin-draft')).not.toBeInTheDocument();
  });

  it('says_that_the_blockers_are_cut_and_searches_the_register', async () => {
    const { user, sent } = await open({ pins: [], hasEndlessBlockers: true });
    await user.click(await screen.findByRole('button', { name: 'Add a pin' }));
    expect(await screen.findByText(/Only the first 1,000 open blockers/)).toBeVisible();

    const box = screen.getByRole('searchbox', { name: 'Search the blockers' });
    // The register takes no more than 100 characters and refuses the request above that.
    expect(box).toHaveAttribute('maxlength', '100');
    await user.type(box, 'ceiling');
    await user.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() => {
      expect(sent(listBlockersRoute.operationId).at(-1)?.[1]).toMatchObject({
        query: { q: 'ceiling', status: 'open' },
      });
    });
  });
});
