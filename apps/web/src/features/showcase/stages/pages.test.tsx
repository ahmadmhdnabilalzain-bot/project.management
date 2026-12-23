/** Each stages page in the real app. */
import { waitFor, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { physicalDirectionClasses, seriousViolations } from '../../../test/axe';
import { TEST_PROJECT } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';

vi.mock('virtual:showcase', () => import('../shell'));

const base = `/projects/${TEST_PROJECT.projectId}/preview/stages`;
const as = (partyType: string) => [{ ...TEST_PROJECT, partyType }];

describe('the stages pages', () => {
  it.each([
    ['overview', 'From design to handover'],
    ['design', 'Design stage'],
    ['tender', 'Tender and award'],
  ])(
    '%s_has_its_heading_the_preview_mark_and_no_axe_finding',
    async (path, heading) => {
      await renderApp({ path: `${base}/${path}`, projects: as('developer') });

      expect(
        await screen.findByRole('heading', { level: 1, name: heading }, { timeout: 10_000 }),
      ).toBeInTheDocument();
      expect(screen.getByText('Preview')).toBeInTheDocument();
      // The tab's name is set just after the heading is drawn; axe reads both.
      await waitFor(() => {
        expect(document.title).not.toBe('');
      });
      expect(await seriousViolations()).toEqual([]);
      expect(physicalDirectionClasses(document.body)).toEqual([]);
    },
    30_000,
  );

  it('shows_the_developer_every_bid', async () => {
    await renderApp({ path: `${base}/tender`, projects: as('developer') });

    expect((await screen.findAllByText('Dunemark Construction LLC')).length).toBeGreaterThan(0);
    expect(screen.getByRole('table', { name: 'Commercial comparison (AED)' })).toBeInTheDocument();
  });

  it('shows_the_contractor_the_award_and_no_other_bid', async () => {
    await renderApp({ path: `${base}/tender`, projects: as('main_contractor') });

    await screen.findByRole('heading', { level: 1, name: 'Tender and award' });
    expect(screen.queryByText(/Dunemark|Wrenmoor/)).toBeNull();
    expect(screen.getByRole('table', { name: 'Contract set, fixed at the award' })).toBeVisible();
  });

  it('reads_in_arabic', async () => {
    await renderApp({ path: `${base}/tender`, language: 'ar', projects: as('developer') });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'المناقصة والترسية' }),
    ).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
  });
});
