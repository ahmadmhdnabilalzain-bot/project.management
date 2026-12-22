import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { detail, fakeDrawings, revision, SUPERSEDED } from '../../test/fake-drawings';
import { renderApp } from '../../test/render-app';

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
    expect(screen.getByText('Not current (rev C01)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download watermarked copy' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Open C02' }));
    expect(await screen.findByText('Current (rev C02)')).toBeInTheDocument();
  });

  it('never_calls_a_work_in_progress_revision_current', async () => {
    const wip = revision({ container: 'wip', code: 'P01', publishedAt: null });
    await open({ detail: detail({ currentRevision: null, revisions: [wip] }) });
    expect(await screen.findByText('In progress, only your company (rev P01)')).toBeInTheDocument();
  });

  it('says_when_the_company_may_see_no_revision', async () => {
    await open({ detail: detail({ currentRevision: null, revisions: [] }) });
    expect(
      await screen.findByText('No revision is open to your company.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download/ })).not.toBeInTheDocument();
  });

  it('offers_no_download_without_the_permission', async () => {
    await open({ detail: detail(), permissions: ['drawing:view'] });
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('button', { name: /Download/ })).not.toBeInTheDocument();
  });

  it.each([403, 404])('says_in_plain_words_that_a_download_is_refused_with_%s', async (status) => {
    await open({ detail: detail(), fileFailure: refusal(status, 'FORBIDDEN', 'file') });
    await userEvent.click(await screen.findByRole('button', { name: 'Download C02' }));
    expect(
      await screen.findByText('This file is not available to your company or your role.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reports_a_download_that_broke_as_an_error', async () => {
    await open({ detail: detail(), fileFailure: refusal(500, 'INTERNAL_ERROR', 'file') });
    await userEvent.click(await screen.findByRole('button', { name: 'Download C02' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The file could not be downloaded');
  });

  it('names_the_current_revision_even_when_the_company_may_not_open_it', async () => {
    await open({ detail: detail({ revisions: [] }) });
    expect(await screen.findByText('Current revision: C02')).toBeInTheDocument();
    expect(screen.getByText('Revision C02 is not open to your company.')).toBeInTheDocument();
    expect(screen.queryByText('Not published')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers_no_way_to_a_current_revision_the_company_may_not_open', async () => {
    await open({ detail: detail({ revisions: [SUPERSEDED] }) });
    expect(await screen.findByRole('alert')).toHaveTextContent('Superseded by C02');
    expect(screen.queryByRole('link', { name: 'Open C02' })).not.toBeInTheDocument();
    expect(screen.getByText('Revision C02 is not open to your company.')).toBeInTheDocument();
  });

  it('says_when_the_revision_asked_for_is_not_open_to_the_company', async () => {
    await open({ detail: detail(), path: `${base}?rev=0190c7a1-0000-7000-8000-00000000dead` });
    expect(
      await screen.findByText('The revision you asked for is not open to your company.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Current (rev C02)')).toBeInTheDocument();
  });

  it('shows_not_found_for_a_drawing_the_server_does_not_give', async () => {
    await open();
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
