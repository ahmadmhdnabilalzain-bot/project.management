/** The screens in the real app: each opens, is free of serious faults, and keeps the party rules. */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { physicalDirectionClasses, seriousViolations } from '../../../test/axe';
import { TEST_PROJECT } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';

vi.mock('virtual:showcase', () => import('../shell'));

const base = `/projects/${TEST_PROJECT.projectId}/preview/quality-safety`;
const asParty = (partyType: typeof TEST_PROJECT.partyType) => [{ ...TEST_PROJECT, partyType }];
const WAIT = { timeout: 8000 };

const PAGES = [
  ['quality', 'Quality overview'],
  ['inspections', 'Work inspections'],
  ['inspections/wir-203', ''],
  ['material-inspections', 'Material inspections'],
  ['material-inspections/mir-302', ''],
  ['ncrs', 'Non-conformities'],
  ['ncrs/ncr-302', ''],
  ['cubes', 'Concrete cube results'],
  ['cubes/cub-001', 'L6 slab'],
  ['snags', 'Snags'],
  ['snags/snag-001', 'Grille opening not framed'],
  ['safety', 'Safety overview'],
  ['permits', 'Permits to work'],
  ['permits/ptw-001', 'Welding of facade bracket plates'],
  ['talks', 'Toolbox talks'],
  ['talks/tbt-001', 'Housekeeping and trip hazards'],
  ['observations', 'Safety observations'],
  ['observations/obs-001', 'Edge protection removed at the lift lobby opening'],
  ['incidents', 'Incidents and near misses'],
  ['incidents/inc-001', ''],
  ['emergency', 'Emergency contacts'],
] as const;

const heading = (name: string) =>
  screen.findByRole('heading', name ? { level: 1, name } : { level: 1 }, WAIT);

describe('quality and safety screens', () => {
  it.each(PAGES)(
    'opens_%s_with_no_serious_violation',
    async (path, title) => {
      await renderApp({ path: `${base}/${path}` });

      expect(await heading(title)).toBeInTheDocument();
      expect(screen.getByText('Preview')).toBeInTheDocument();
      expect(await seriousViolations()).toEqual([]);
      expect(physicalDirectionClasses(document.body)).toEqual([]);
    },
    30_000,
  );

  it.each(['quality', 'permits', 'snags', 'ncrs/ncr-302'])(
    'reads_%s_in_arabic',
    async (path) => {
      await renderApp({ path: `${base}/${path}`, language: 'ar' });

      expect(await heading('')).toHaveTextContent(/[؀-ۿ]/);
      expect(document.documentElement.dir).toBe('rtl');
      expect(await seriousViolations()).toEqual([]);
    },
    30_000,
  );
});

describe('what a party reads', () => {
  it('shows_a_back_charge_to_a_company_of_its_contract', async () => {
    await renderApp({ path: `${base}/ncrs/ncr-302` });

    expect(await screen.findByText(/Estimated back-charge/, {}, WAIT)).toHaveTextContent('18,500');
  });

  it.each(['developer', 'lead_consultant'] as const)(
    'shows_no_cost_at_all_to_the_%s',
    async (partyType) => {
      await renderApp({ path: `${base}/ncrs/ncr-302`, projects: asParty(partyType) });
      await heading('');

      expect(screen.queryByText(/back-charge|18,500|Cost between/i)).toBeNull();
    },
  );

  it('names_a_site_contact_to_their_own_company', async () => {
    await renderApp({ path: `${base}/emergency` });

    expect(await screen.findByText('Ilse Marbury', {}, WAIT)).toBeInTheDocument();
  });

  it('names_no_worker_of_another_company', async () => {
    await renderApp({ path: `${base}/emergency`, projects: asParty('developer') });
    await heading('');

    expect(screen.queryByText('Ilse Marbury')).toBeNull();
    expect(screen.queryByText('Dario Quennell')).toBeNull();
  });

  it('lists_the_people_of_a_permit_as_roles_and_numbers', async () => {
    await renderApp({ path: `${base}/permits/ptw-001` });

    const table = await screen.findByRole('table', { name: 'People on the permit' }, WAIT);
    expect(table).toHaveTextContent('Fire watch');
    expect(table).not.toHaveTextContent(/Marbury|Quennell/);
  });
});
