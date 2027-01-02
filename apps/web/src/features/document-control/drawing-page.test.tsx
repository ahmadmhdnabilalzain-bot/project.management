import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { logger } from '../../observability/logger';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { detail, fakeDrawings, revision, SUPERSEDED } from '../../test/fake-drawings';
import { renderApp } from '../../test/render-app';
import type { SheetHooks } from './sheet-renderer';
import { SheetRefusedError } from './sheet-source';

// jsdom cannot draw: the PDF library is replaced at its one seam.
const openSheet = vi.hoisted(() => vi.fn());
vi.mock('./sheet-renderer', () => ({ openSheet }));
const SHEET = {
  pageCount: 2,
  render: () => ({ done: Promise.resolve(), cancel: () => undefined }),
  destroy: () => undefined,
};
openSheet.mockResolvedValue(SHEET);

/** A badge: one element whose text is split only by the direction isolate. */
const badge = (text: string) => (_: string, element: Element | null) =>
  element?.firstElementChild?.tagName === 'BDI' && element.textContent === text;

const base = `/projects/${TEST_PROJECT.projectId}/document-control/drawings/${detail().id}`;

async function open(
  options: {
    detail?: ReturnType<typeof detail>;
    path?: string;
    permissions?: string[];
    fileFailure?: Error;
    printFailure?: Error;
    printHeaders?: Record<string, string>;
  } = {},
) {
  const drawings = fakeDrawings({
    ...(options.printFailure ? { printFailure: options.printFailure } : {}),
    ...(options.printHeaders ? { printHeaders: options.printHeaders } : {}),
    ...(options.detail ? { detail: options.detail } : {}),
    ...(options.fileFailure ? { fileFailure: options.fileFailure } : {}),
  });
  return renderApp({
    path: options.path ?? base,
    apiClient: drawings.client,
    permissions: options.permissions ?? ['drawing:view', 'drawing:download'],
  });
}

describe('one drawing', () => {
  it('opens_on_the_current_revision_and_says_so', async () => {
    await open({ detail: detail() });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Level 5 toilet core layout' }),
    ).toBeInTheDocument();
    expect(screen.getByText(badge('C02 · Current'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download C02' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('warns_on_a_superseded_revision_and_leads_back_to_the_current_one', async () => {
    await open({ detail: detail(), path: `${base}?rev=${SUPERSEDED.id}` });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Superseded by C02. Do not build from this.',
    );
    expect(screen.getByText(badge('C01 · Superseded'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download watermarked copy' })).toBeInTheDocument();
    // The revision on screen is the one marked in the list.
    expect(screen.getByRole('link', { name: /^C01/ })).toHaveAttribute('aria-current');
    expect(screen.getByRole('link', { name: /^C02/ })).not.toHaveAttribute('aria-current');
    await userEvent.click(screen.getByRole('link', { name: 'Open C02' }));
    expect(await screen.findByText(badge('C02 · Current'))).toBeInTheDocument();
  });

  it('never_calls_a_work_in_progress_revision_current', async () => {
    const wip = revision({ container: 'wip', code: 'P01', publishedAt: null });
    await open({ detail: detail({ currentRevision: null, revisions: [wip] }) });
    expect(await screen.findByText(badge('P01 · Not published'))).toBeInTheDocument();
    expect(screen.getByText('In progress, only your company')).toBeInTheDocument();
  });

  it('shows_the_refusal_when_a_read_is_refused_after_the_sheet_opened', async () => {
    let failLater: (error: unknown) => void = () => undefined;
    openSheet.mockImplementationOnce((_url: string, hooks: SheetHooks) => {
      failLater = hooks.onFailure;
      return Promise.resolve(SHEET);
    });
    await open({ detail: detail() });
    await screen.findByText('Page 1 of 2');
    act(() => {
      failLater(new SheetRefusedError('The file was refused.'));
    });
    expect(
      screen.getByText('This file is not available to your company or your role.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /^Sheet of/ })).not.toBeInTheDocument();
  });

  it('asks_for_a_new_link_without_opening_the_sheet_again', async () => {
    let renew: () => Promise<string> = () => Promise.resolve('');
    openSheet.mockClear();
    openSheet.mockImplementationOnce((_url: string, hooks: SheetHooks) => {
      renew = hooks.renewUrl;
      return Promise.resolve(SHEET);
    });
    await open({ detail: detail() });
    await userEvent.click(await screen.findByRole('button', { name: 'Next page' }));
    await act(async () => {
      expect(await renew()).toBe('https://files.example/drawing.pdf');
    });
    expect(openSheet).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
  });

  it('says_that_a_superseded_revision_has_no_marked_copy_yet', async () => {
    await open({
      detail: detail(),
      path: `${base}?rev=${SUPERSEDED.id}`,
      fileFailure: refusal(404, 'NOT_FOUND', 'file'),
    });
    expect(
      await screen.findByText('A marked copy of this revision is not available yet.'),
    ).toBeInTheDocument();
  });

  it('says_when_the_company_may_see_no_revision', async () => {
    await open({ detail: detail({ currentRevision: null, revisions: [] }) });
    expect(
      await screen.findByText('No revision is open to your company yet. Ask Gulf Build for it.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download/ })).not.toBeInTheDocument();
    // One message, in the sheet's place: no empty list of revisions, no second notice.
    expect(screen.queryByRole('heading', { name: 'Revisions' })).not.toBeInTheDocument();
    expect(screen.queryByText('No sheet to show.')).not.toBeInTheDocument();
  });

  it('draws_the_sheet_of_the_revision_shown_and_turns_its_pages', async () => {
    await open({ detail: detail() });
    expect(
      await screen.findByRole('img', { name: 'Sheet of MT-AR-L05-202, revision C02' }),
    ).toBeInTheDocument();
    expect(openSheet).toHaveBeenLastCalledWith(
      'https://files.example/drawing.pdf',
      expect.anything(),
    );
    expect(await screen.findByText('Page 1 of 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
  });

  it('keeps_the_sheet_when_the_window_narrows_to_a_phone', async () => {
    let isNarrow = false;
    const listeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        return query === '(max-width: 767px)' && isNarrow;
      },
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    }));
    await open({ detail: detail() });
    await userEvent.click(await screen.findByRole('button', { name: 'Next page' }));
    act(() => {
      isNarrow = true;
      for (const listener of listeners) listener();
    });
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show the sheet' })).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('says_that_the_sheet_could_not_be_shown', async () => {
    const warn = vi.spyOn(logger, 'warn');
    openSheet.mockRejectedValueOnce(
      new Error('Unexpected response while retrieving "https://files.example/a.pdf?sig=abc"'),
    );
    await open({ detail: detail() });
    expect(await screen.findByText('The sheet could not be shown')).toBeInTheDocument();
    expect(warn).toHaveBeenCalledWith('The sheet could not be shown.', { errorName: 'Error' });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('sig=abc');
    expect(screen.queryByText(/Unexpected response/)).not.toBeInTheDocument();
    warn.mockRestore();
  });

  const WITHHELD =
    'A newer published revision exists that your company has not been given. Ask the consultant for it.';

  it('says_once_that_a_newer_revision_was_not_given_and_calls_nothing_current', async () => {
    // As the server answers then: no current revision, and the one given is superseded.
    const given = revision({ container: 'archived', archiveReason: 'superseded' });
    await open({
      detail: detail({
        currentRevision: null,
        publishedRevisionWithheld: true,
        revisions: [given],
      }),
    });
    expect(await screen.findAllByText(WITHHELD)).toHaveLength(1);
    expect(screen.queryByText(/Current/)).not.toBeInTheDocument();
  });

  it('does_not_call_a_drawing_unpublished_when_its_revision_was_not_given', async () => {
    await open({
      detail: detail({ currentRevision: null, publishedRevisionWithheld: true, revisions: [] }),
    });
    expect(await screen.findByText(WITHHELD)).toBeInTheDocument();
    expect(screen.queryByText('Not published')).not.toBeInTheDocument();
  });

  it('offers_no_download_without_the_permission', async () => {
    await open({ detail: detail(), permissions: ['drawing:view'] });
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('button', { name: /Download/ })).not.toBeInTheDocument();
  });

  it.each([403, 404])('says_in_plain_words_that_a_download_is_refused_with_%s', async (status) => {
    await open({ detail: detail(), fileFailure: refusal(status, 'FORBIDDEN', 'file') });
    await userEvent.click(await screen.findByRole('button', { name: 'Download C02' }));
    await waitFor(() => {
      // Once under the button, once where the sheet would be.
      expect(
        screen.getAllByText('This file is not available to your company or your role.'),
      ).toHaveLength(2);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reports_a_download_that_broke_as_an_error', async () => {
    await open({ detail: detail(), fileFailure: refusal(500, 'INTERNAL_ERROR', 'file') });
    await userEvent.click(await screen.findByRole('button', { name: 'Download C02' }));
    expect(await screen.findByText('The file could not be downloaded')).toBeInTheDocument();
  });

  it('forgets_a_download_failure_when_another_revision_is_shown', async () => {
    await open({ detail: detail(), fileFailure: refusal(500, 'INTERNAL_ERROR', 'file') });
    await userEvent.click(await screen.findByRole('button', { name: 'Download C02' }));
    expect(await screen.findByText('The file could not be downloaded')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('link', { name: /^C01/ }));

    await screen.findByRole('button', { name: 'Download watermarked copy' });
    expect(screen.queryByText('The file could not be downloaded')).not.toBeInTheDocument();
  });

  it.each([
    ['en', 'Issued for construction, no contract revision published yet', 'C02 · Preliminary'],
    ['ar', 'صدر للتنفيذ، ولم تُنشر مراجعة تعاقدية بعد', 'C02 · أولي'],
  ] as const)(
    'says_that_no_contract_revision_is_published_and_calls_nothing_current (%s)',
    async (language, sentence, state) => {
      const drawings = fakeDrawings({ detail: detail({ contractRevisionPending: true }) });

      await renderApp({
        path: base,
        language,
        apiClient: drawings.client,
        permissions: ['drawing:view'],
      });

      expect(await screen.findByRole('alert')).toHaveTextContent(sentence);
      expect(screen.getByText(badge(state))).toBeInTheDocument();
      expect(screen.queryByText(/^(Current|ساري)$/)).not.toBeInTheDocument();
      expect(screen.queryByText(badge('C02 · Current'))).not.toBeInTheDocument();
    },
  );

  it('calls_a_void_drawing_void_and_never_current', async () => {
    await open({ detail: detail({ status: 'void' }) });
    expect(await screen.findByRole('alert')).toHaveTextContent('Do not build from it');
    expect(screen.getAllByText('Void').length).toBeGreaterThan(0);
    expect(screen.queryByText('Current')).not.toBeInTheDocument();
    expect(screen.queryByText(badge('C02 · Current'))).not.toBeInTheDocument();
  });

  it('names_the_current_revision_even_when_the_company_may_not_open_it', async () => {
    await open({ detail: detail({ revisions: [] }) });
    // The success mark here too: the code is current whether or not it may be opened.
    const current = await screen.findByText(badge('C02 · Current'));
    // What a reader sees: a dot in the positive colour, and beside it the word.
    const mark = current.closest('[data-tone="success"]');
    expect(mark).toHaveTextContent('C02 · Current');
    expect(mark?.querySelector('[aria-hidden="true"]')).toHaveClass('bg-positive');
    expect(
      screen.getByText('Revision C02 is not open to your company. Ask Gulf Build for it.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Not published')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers_no_way_to_a_current_revision_the_company_may_not_open', async () => {
    await open({ detail: detail({ revisions: [SUPERSEDED] }) });
    expect(await screen.findByRole('alert')).toHaveTextContent('Superseded by C02');
    expect(screen.queryByRole('link', { name: 'Open C02' })).not.toBeInTheDocument();
    expect(
      screen.getByText('Revision C02 is not open to your company. Ask Gulf Build for it.'),
    ).toBeInTheDocument();
  });

  it('says_when_the_revision_asked_for_is_not_open_to_the_company', async () => {
    await open({ detail: detail(), path: `${base}?rev=0190c7a1-0000-7000-8000-00000000dead` });
    expect(
      await screen.findByText(
        'The revision you asked for is not open to your company. Ask Gulf Build for it.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(badge('C02 · Current'))).toBeInTheDocument();
  });

  it('shows_not_found_for_a_drawing_the_server_does_not_give', async () => {
    await open();
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});

describe('printing a drawing', () => {
  const stubObjectUrls = () => {
    URL.createObjectURL = vi.fn(() => 'blob:print-copy');
    URL.revokeObjectURL = vi.fn();
  };

  it('fetches_the_print_copy_and_says_which_paper_to_choose', async () => {
    stubObjectUrls();
    await open({ detail: detail() });

    await userEvent.click(await screen.findByRole('button', { name: 'Print C02' }));

    expect(await screen.findByText(/A1 landscape/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the print copy' })).toHaveAttribute(
      'href',
      'blob:print-copy',
    );
    expect(document.querySelector('iframe')?.getAttribute('src')).toBe('blob:print-copy');
  });

  it('warns_that_a_copy_with_a_strip_prints_smaller', async () => {
    stubObjectUrls();
    await open({
      detail: detail(),
      printHeaders: { 'x-pm-print-strip-pages': '1', 'x-pm-print-sheet-mm': '500x300' },
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Print C02' }));

    expect(await screen.findByText(/500 × 300 mm/)).toBeInTheDocument();
    expect(screen.getByText(/prints slightly smaller/)).toBeInTheDocument();
  });

  it('says_why_when_no_copy_can_be_made_yet', async () => {
    await open({
      detail: detail(),
      printFailure: refusal(409, 'DRAWING_PRINT_NOT_READY', 'printDrawingRevision'),
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Print C02' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('being prepared');
  });

  it('is_not_offered_to_a_person_who_may_not_take_a_copy', async () => {
    await open({ detail: detail(), permissions: ['drawing:view'] });

    await screen.findByRole('heading', { level: 1 });

    expect(screen.queryByRole('button', { name: /^Print/ })).not.toBeInTheDocument();
  });
});
