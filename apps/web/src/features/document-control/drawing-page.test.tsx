import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { logger } from '../../observability/logger';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { detail, fakeDrawings, revision, SUPERSEDED } from '../../test/fake-drawings';
import { renderApp } from '../../test/render-app';

// jsdom cannot draw: the PDF library is replaced at its one seam.
const openSheet = vi.hoisted(() => vi.fn());
vi.mock('./sheet-renderer', () => ({ openSheet }));
openSheet.mockResolvedValue({
  pageCount: 2,
  render: () => ({ done: Promise.resolve(), cancel: () => undefined }),
  destroy: () => undefined,
});

const base = `/projects/${TEST_PROJECT.projectId}/document-control/drawings/${detail().id}`;

async function open(
  options: {
    detail?: ReturnType<typeof detail>;
    path?: string;
    permissions?: string[];
    fileFailure?: Error;
  } = {},
) {
  const drawings = fakeDrawings({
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
    expect(screen.getByText('Current (rev C02)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download C02' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('warns_on_a_superseded_revision_and_leads_back_to_the_current_one', async () => {
    await open({ detail: detail(), path: `${base}?rev=${SUPERSEDED.id}` });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Superseded by C02. Do not build from this.',
    );
    expect(screen.getByText('Superseded (rev C01)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download watermarked copy' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Open C02' }));
    expect(await screen.findByText('Current (rev C02)')).toBeInTheDocument();
  });

  it('never_calls_a_work_in_progress_revision_current', async () => {
    const wip = revision({ container: 'wip', code: 'P01', publishedAt: null });
    await open({ detail: detail({ currentRevision: null, revisions: [wip] }) });
    expect(await screen.findByText('Not published (rev P01)')).toBeInTheDocument();
    expect(screen.getByText('In progress, only your company')).toBeInTheDocument();
  });

  it('says_when_the_company_may_see_no_revision', async () => {
    await open({ detail: detail({ currentRevision: null, revisions: [] }) });
    expect(
      await screen.findByText('No revision is open to your company yet. Ask Gulf Build for it.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download/ })).not.toBeInTheDocument();
  });

  it('draws_the_sheet_of_the_revision_shown_and_turns_its_pages', async () => {
    await open({ detail: detail() });
    expect(
      await screen.findByRole('img', { name: 'Sheet of MT-AR-L05-202, revision C02' }),
    ).toBeInTheDocument();
    expect(openSheet).toHaveBeenLastCalledWith('https://files.example/drawing.pdf');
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
    expect(warn).toHaveBeenCalledWith('The sheet could not be opened.', { errorName: 'Error' });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('sig=abc');
    expect(screen.queryByText(/Unexpected response/)).not.toBeInTheDocument();
    warn.mockRestore();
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

  it('names_the_current_revision_even_when_the_company_may_not_open_it', async () => {
    await open({ detail: detail({ revisions: [] }) });
    expect(await screen.findByText('Current revision: C02')).toBeInTheDocument();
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
    expect(screen.getByText('Current (rev C02)')).toBeInTheDocument();
  });

  it('shows_not_found_for_a_drawing_the_server_does_not_give', async () => {
    await open();
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
