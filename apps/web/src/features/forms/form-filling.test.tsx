/** What must survive on a phone on site: typed answers, through a save, a photo, a reload. */
import {
  createFormSignatureChallengeRoute,
  saveFormValuesRoute,
  type AttachmentResponse,
  type FormSubmissionDetail,
  type RouteContract,
} from '@pm/contracts';
import { onlineManager } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/errors';
import { forgetOthers, forgetUnsent } from '../../api/unsent-work';
import type * as UploadModule from '../../api/upload-record-file';
import { uploadRecordFile } from '../../api/upload-record-file';
import { TEST_PROJECT } from '../../test/fake-api';
import {
  fakeForms,
  PLACE_ID,
  submission,
  SUBMISSION_ID,
  type FakeForms,
} from '../../test/fake-forms';
import { renderApp } from '../../test/render-app';

vi.mock('../../api/upload-record-file', async (actual) => ({
  ...(await actual<typeof UploadModule>()),
  uploadRecordFile: vi.fn(),
}));

const BASE = `/projects/${TEST_PROJECT.projectId}/forms`;
const FORM = `${BASE}/${SUBMISSION_ID}`;
const PERMISSIONS = [
  'form_submission:view',
  'form_submission:create',
  'form_submission:edit',
  'form_submission:submit',
  'attachment:add',
];
const FILE_ID = '0190c7a1-0000-7000-8000-0000000000f1';

afterEach(() => {
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

async function open(server: FakeForms = {}, path = FORM) {
  const fake = fakeForms(server);
  const app = await renderApp({ path, permissions: PERMISSIONS, apiClient: fake.client });
  const sent = (route: RouteContract) =>
    fake.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

/** A call held back until the test lets it go. */
function gate() {
  let release: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    wait,
    release: () => {
      release();
    },
  };
}

const apiError = (code: string, status: number, errors?: { path: string; message: string }[]) =>
  new ApiError({
    code,
    message: code,
    operation: saveFormValuesRoute.operationId,
    status,
    ...(errors ? { problem: { errors } as never } : {}),
  });

/** With the checklist item that takes photos. */
const withPhotos = (): FormSubmissionDetail => {
  const record = submission();
  const document = structuredClone(record.document) as {
    sections: { fields: Record<string, unknown>[] }[];
  };
  const item = document.sections[0]?.fields[1];
  if (item) item['photos'] = { max: 3 };
  return { ...record, document };
};

const note = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note' });

describe('answers typed while a request is on its way', () => {
  it('stay_marked_unsaved_and_are_saved_again_before_anything_is_signed', async () => {
    const user = userEvent.setup();
    const first = gate();
    let saves = 0;
    const { sent } = await open({
      intercept: (route, options, change) => {
        if (route.operationId !== saveFormValuesRoute.operationId) return undefined;
        saves += 1;
        const { values } = options?.body as { values: Record<string, unknown> };
        return saves === 1 ? first.wait.then(() => change({ values })) : undefined;
      },
    });
    await user.click(await screen.findByRole('radio', { name: 'No' }));
    await user.type(note(), 'Blocked');
    await user.click(screen.getByRole('button', { name: 'Sign and submit' }));
    await user.type(note(), ' by pipes');
    first.release();

    await screen.findByRole('dialog', { name: 'Sign and submit' });
    expect(sent(saveFormValuesRoute).at(-1)).toMatchObject({
      ifMatch: 2,
      body: { values: { walkways: { value: 'no', note: 'Blocked by pipes' } } },
    });
    expect(sent(createFormSignatureChallengeRoute)[0]).toMatchObject({ ifMatch: 3 });
  });

  it('are_not_wiped_by_a_photo_that_finishes_uploading', async () => {
    const user = userEvent.setup();
    const upload = gate();
    vi.mocked(uploadRecordFile).mockImplementation(async () => {
      await upload.wait;
      return { id: FILE_ID } as Awaited<ReturnType<typeof uploadRecordFile>>;
    });
    const { sent } = await open({ record: withPhotos() });
    await user.click(await screen.findByRole('radio', { name: 'No' }));
    await user.upload(
      screen.getByLabelText('Add photos'),
      new File(['x'], 'walkway.png', { type: 'image/png' }),
    );
    await user.type(note(), 'Typed meanwhile');
    await user.selectOptions(screen.getByRole('combobox', { name: /Area/ }), PLACE_ID);
    upload.release();

    await screen.findByRole('button', { name: 'Remove file 1' });
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await screen.findByText('Draft saved');
    expect(sent(saveFormValuesRoute)[0]).toMatchObject({
      body: {
        values: {
          area: { lbsNodeId: PLACE_ID },
          walkways: { value: 'no', note: 'Typed meanwhile', photos: [FILE_ID] },
        },
      },
    });
  });
});

describe('answers that are not saved', () => {
  it('come_back_after_the_page_is_opened_again', async () => {
    const user = userEvent.setup();
    const first = await open();
    await user.click(await screen.findByRole('radio', { name: 'No' }));
    await user.type(note(), 'Kept on the phone');
    first.unmount();

    await open();
    expect(await screen.findByRole('radio', { name: 'No' })).toBeChecked();
    expect(note().value).toBe('Kept on the phone');
    expect(screen.getByText('Changes not saved yet')).toBeTruthy();
  });

  it('are_asked_about_before_leaving', async () => {
    const user = userEvent.setup();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { router } = await open();
    await user.click(await screen.findByRole('radio', { name: 'Yes' }));
    void router.navigate({ to: BASE });
    await waitFor(() => {
      expect(ask).toHaveBeenCalled();
    });
    expect(ask).toHaveBeenCalledWith('Your answers are not saved yet. Leave this form?');
    expect(router.state.location.pathname).toBe(FORM);
  });

  it('survive_a_save_from_another_tab_and_the_person_chooses', async () => {
    const user = userEvent.setup();
    let isStale = true;
    const { sent } = await open({
      intercept: (route, _options, change) => {
        if (route.operationId !== saveFormValuesRoute.operationId || !isStale) return undefined;
        isStale = false;
        return change({ values: { walkways: { value: 'yes' } } }).then(() =>
          Promise.reject(apiError('STALE_VERSION', 409)),
        );
      },
    });
    await user.click(await screen.findByRole('radio', { name: 'No' }));
    await user.type(note(), 'Mine');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    await screen.findByText('This form was saved somewhere else');
    expect(note().value).toBe('Mine');
    await user.click(screen.getByRole('button', { name: 'Keep what is on this screen' }));
    await screen.findByText('Draft saved');
    expect(sent(saveFormValuesRoute).at(-1)).toMatchObject({
      ifMatch: 2,
      body: { values: { walkways: { value: 'no', note: 'Mine' } } },
    });
  });

  it('can_be_given_up_for_the_saved_ones', async () => {
    const user = userEvent.setup();
    await open({
      intercept: (route, _options, change) =>
        route.operationId === saveFormValuesRoute.operationId
          ? change({ values: { walkways: { value: 'yes' } } }).then(() =>
              Promise.reject(apiError('STALE_VERSION', 409)),
            )
          : undefined,
    });
    await user.click(await screen.findByRole('radio', { name: 'No' }));
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await user.click(await screen.findByRole('button', { name: 'Use the saved answers' }));
    expect(screen.getByRole('radio', { name: 'Yes' })).toBeChecked();
    expect(screen.queryByText('This form was saved somewhere else')).toBeNull();
  });
});

describe('a shared device', () => {
  const kept = () => Object.keys(window.sessionStorage).filter((key) => key.includes('form-draft'));

  it('keeps_nothing_of_the_person_who_signed_out_or_of_anyone_else', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('radio', { name: 'No' }));
    const [own] = kept();
    window.sessionStorage.setItem('pm.form-draft.someone-else:x', '{}');

    forgetOthers(own?.split('.').at(-1)?.split(':')[0] ?? '');
    expect(kept()).toEqual([own]);
    forgetUnsent();
    expect(kept()).toEqual([]);
  });
});

describe('a session ended for the person', () => {
  it('takes_the_answers_kept_in_the_tab_with_it', async () => {
    const user = userEvent.setup();
    const app = await open();
    await user.click(await screen.findByRole('radio', { name: 'No' }));
    window.sessionStorage.setItem('pm.markup:someone:sheet', '{}');
    app.api.state.user = 'revoked';
    app.onUnauthorized(
      new ApiError({ code: 'SESSION_REVOKED', message: 'x', operation: 'x', status: 401 }),
    );
    await waitFor(() => {
      expect(app.assign).toHaveBeenCalledWith('/signed-out?reason=revoked');
    });
    const left = Object.keys(window.sessionStorage);
    expect(left.filter((key) => /form-draft|pm\.markup/.test(key))).toEqual([]);
  });
});

describe('a file still on its way', () => {
  it('holds_back_signing', async () => {
    const user = userEvent.setup();
    vi.mocked(uploadRecordFile).mockImplementation(() => new Promise(() => undefined));
    await open({ record: withPhotos() });
    await user.click(await screen.findByRole('radio', { name: 'No' }));
    await user.upload(
      screen.getByLabelText('Add photos'),
      new File(['x'], 'walkway.png', { type: 'image/png' }),
    );
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sign and submit' })).toBeDisabled();
    });
  });
});

describe('a photo added without a connection', () => {
  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it('is_tried_at_once_and_never_holds_the_buttons', async () => {
    const user = userEvent.setup();
    vi.mocked(uploadRecordFile).mockRejectedValue(apiError('API_NETWORK_ERROR', 0));
    await open({ record: withPhotos() });
    await user.click(await screen.findByRole('radio', { name: 'No' }));
    onlineManager.setOnline(false);
    await user.upload(
      screen.getByLabelText('Add photos'),
      new File(['x'], 'walkway.png', { type: 'image/png' }),
    );

    await waitFor(() => {
      expect(uploadRecordFile).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: 'Sign and submit' })).toBeEnabled();
    });
  });
});

describe('a save that is refused', () => {
  it('says_so_by_the_buttons_and_goes_to_the_first_answer_at_fault', async () => {
    const user = userEvent.setup();
    await open({
      intercept: (route) =>
        route.operationId === saveFormValuesRoute.operationId
          ? Promise.reject(
              apiError('VALIDATION_FAILED', 422, [
                { path: 'values.walkways', message: 'FIELD_NOTE_REQUIRED' },
              ]),
            )
          : undefined,
    });
    await user.click(await screen.findByRole('radio', { name: 'No' }));
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    const bar = screen.getByRole('region', { name: 'Save and submit' });
    expect(await within(bar).findByText('Not saved. Fix what is marked.')).toBeTruthy();
    expect(screen.queryByText('The page could not be shown.')).toBeNull();
    const chosen = screen.getByRole('radio', { name: 'No' });
    await waitFor(() => {
      expect(document.activeElement).toBe(chosen);
    });
    expect(chosen.getAttribute('aria-invalid')).toBe('true');
    expect(chosen).toHaveAccessibleDescription('Write a note.');
  });

  it('says_not_submitted_when_the_draft_was_saved_and_submitting_was_refused', async () => {
    const user = userEvent.setup();
    await open({
      intercept: (route) =>
        route.operationId === createFormSignatureChallengeRoute.operationId
          ? Promise.reject(
              apiError('VALIDATION_FAILED', 422, [
                { path: 'values.area', message: 'FIELD_REQUIRED' },
              ]),
            )
          : undefined,
    });
    await user.click(await screen.findByRole('radio', { name: 'Yes' }));
    await user.click(screen.getByRole('button', { name: 'Sign and submit' }));

    const bar = screen.getByRole('region', { name: 'Save and submit' });
    expect(await within(bar).findByText('Not submitted. Fix what is marked.')).toBeTruthy();
    // By the buttons on a phone, so no bigger than what it has to say.
    expect(within(bar).queryByRole('heading')).toBeNull();
  });

  it('marks_a_required_checklist_item', async () => {
    await open();
    const item = await screen.findByRole('group', { name: /Walkways are clear/ });
    expect(within(item).getByText('*')).toBeTruthy();
  });
});

const photo: AttachmentResponse = {
  id: FILE_ID,
  filename: 'walkway.png',
  status: 'clean',
  contentType: 'image/png',
} as unknown as AttachmentResponse;

describe('a submitted form', () => {
  const submitted = submission({
    status: 'submitted',
    revisionNo: 1,
    isMine: false,
    values: {
      area: { lbsNodeId: PLACE_ID },
      walkways: { value: 'no', note: 'Blocked.', photos: [FILE_ID] },
    },
    revisions: [
      {
        revisionNo: 1,
        submittedAt: '2026-12-20T08:30:00.000Z',
        submittedByUserId: '0190c7a1-0000-7000-8000-0000000000b1',
        signer: { name: 'Sara Haddad', companyEn: 'Main Contracting', companyAr: null },
        correctionReason: null,
        values: {},
        sha256: 'b'.repeat(64),
        signatureEventId: '0190c7a1-0000-7000-8000-0000000000b2',
      },
    ],
  });

  it('says_who_signed_it_for_which_company', async () => {
    await open({ record: submitted, files: [photo] });
    expect(await screen.findByText('Signed by Sara Haddad for Main Contracting')).toBeTruthy();
  });

  it('puts_what_failed_first_and_says_how_many', async () => {
    await open({ record: submitted, files: [photo] });
    expect(await screen.findByText('1 item not passed')).toBeTruthy();
    const terms = screen.getAllByRole('term').map((term) => term.textContent);
    expect(terms.indexOf('Walkways are clear')).toBeLessThan(terms.indexOf('Area'));
  });

  it('opens_the_photo_beside_its_item', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(new Uint8Array([1, 2, 3])))),
    );
    // The browser's own pieces jsdom lacks: everything is on screen, and a blob has an address.
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly seen: IntersectionObserverCallback) {}
        observe() {
          this.seen([{ isIntersecting: true } as IntersectionObserverEntry], this as never);
        }
        disconnect = vi.fn();
      },
    );
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:photo', revokeObjectURL: () => undefined }),
    );
    const user = userEvent.setup();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    await open({ record: submitted, files: [photo] });
    const picture = await screen.findByRole('img', { name: 'walkway.png' });
    expect(picture.getAttribute('src')).toBe('blob:photo');
    await user.click(screen.getByRole('button', { name: 'Download walkway.png' }));
    await waitFor(() => {
      expect(click).toHaveBeenCalled();
    });
    vi.unstubAllGlobals();
  });
});
