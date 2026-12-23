/** Each authority page in the real app, in both languages. */
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { physicalDirectionClasses, seriousViolations } from '../../../test/axe';
import { TEST_PROJECT } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';

vi.mock('virtual:showcase', () => import('../shell'));

const base = `/projects/${TEST_PROJECT.projectId}/preview/authority`;
const developer = [{ ...TEST_PROJECT, partyType: 'developer' }];

describe('the authority pages', () => {
  it.each([
    ['board', 'Approvals by stage'],
    ['register', 'Approvals register'],
    ['register/apv-031', 'Road closure for the chiller delivery by mobile crane'],
    ['inspections', 'Governmental inspections'],
    ['inspections/ins-012', 'Fire alarm and smoke control, first fix'],
    ['readiness', 'Ready for handover'],
  ])(
    '%s_has_its_heading_the_preview_mark_and_no_axe_finding',
    async (path, heading) => {
      await renderApp({ path: `${base}/${path}`, projects: developer });

      expect(
        await screen.findByRole('heading', { level: 1, name: heading }, { timeout: 10_000 }),
      ).toBeInTheDocument();
      expect(screen.getByText('Preview')).toBeInTheDocument();
      // The tab's name is set just after the heading is drawn; axe reads both.
      await waitFor(() => {
        expect(document.title).toContain(heading);
      });
      expect(await seriousViolations()).toEqual([]);
      expect(physicalDirectionClasses(document.body)).toEqual([]);
    },
    30_000,
  );

  it('leads_from_a_failed_visit_to_the_report_it_raised', async () => {
    await renderApp({ path: `${base}/inspections/ins-007`, projects: developer });

    expect(await screen.findByRole('link', { name: /NCR-LH-0001/ })).toBeInTheDocument();
  });

  it('reads_in_arabic', async () => {
    await renderApp({ path: `${base}/register/apv-020`, language: 'ar', projects: developer });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'رخصة البناء وشهادة تعيين الحدود' }),
    ).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('keeps_a_contractors_fee_from_the_developer', async () => {
    await renderApp({ path: `${base}/register/apv-022`, projects: developer });

    expect(await screen.findByText('Paid')).toBeInTheDocument();
    expect(screen.queryByText(/AED/)).toBeNull();
  });
});
