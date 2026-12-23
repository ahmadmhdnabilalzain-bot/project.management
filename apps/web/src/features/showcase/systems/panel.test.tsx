/** "Specified and submitted" on the real review page of a submittal. */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TEST_PROJECT } from '../../../test/fake-api';
import { fakeSubmittals, submittal } from '../../../test/fake-submittals';
import { renderApp } from '../../../test/render-app';

vi.mock('virtual:showcase', () => import('../shell'));
// The viewer draws on a canvas with a worker; this test is about the panel.
vi.mock('../../document-control/sheet-viewer', () => ({ SheetViewer: () => null }));

async function open(title: string) {
  const record = submittal({ titleEn: title });
  await renderApp({
    path: `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${record.id}`,
    permissions: ['submittal:view'],
    apiClient: fakeSubmittals({ records: [record] }).client,
  });
}

describe('the panel on a submittal', () => {
  it('opens_the_comparison_of_the_same_submittal', async () => {
    await open('Fire alarm and detection system');

    expect(
      await screen.findByRole('link', { name: 'Open the comparison' }, { timeout: 10_000 }),
    ).toHaveAttribute(
      'href',
      `/projects/${TEST_PROJECT.projectId}/preview/systems/systems/sys-fire-alarm`,
    );
  }, 20_000);

  it('stays_away_from_a_submittal_it_does_not_know', async () => {
    await open('Something else entirely');

    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('heading', { name: /Specified and submitted/ })).toBeNull();
  }, 20_000);
});
