/** The screens in the real app: each opens, is free of serious faults, and keeps the party rules. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

describe('permits at the hour', () => {
  // Dubai is four hours ahead of UTC.
  it.each([
    ['07:30', '2026-12-23T03:30:00Z', 6],
    ['12:00', '2026-12-23T08:00:00Z', 7],
    ['17:30', '2026-12-23T13:30:00Z', 6],
    ['21:00', '2026-12-23T17:00:00Z', 3],
    ['23:30', '2026-12-23T19:30:00Z', 3],
    ['Sunday', '2026-12-27T08:00:00Z', 0],
  ])('at_%s_the_overview_the_list_and_the_home_tile_agree', async (_, now, count) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(now));
    try {
      const { tiles } = await import('./tile');
      const tile = await tiles
        .find((each) => each.id === 'safety')
        ?.load({ side: 'client', companyId: undefined } as never);
      expect(tile?.value).toBe(count);

      await renderApp({ path: `${base}/safety` });
      await heading('Safety overview');
      const label = await screen.findByText('Permits in force now', undefined, WAIT);
      expect(label.parentElement).toHaveTextContent(new RegExp(`now\\s*${String(count)}`));
      if (count === 0) {
        expect(screen.getByText(/The site is closed today/)).toBeInTheDocument();
      } else {
        const rows = within(
          screen.getByRole('table', { name: 'In force or asked for today' }),
        ).getAllByRole('row');
        expect(rows.filter((row) => /\d+ (h \d+ )?min left/.test(row.textContent))).toHaveLength(
          count,
        );
        expect(document.body).not.toHaveTextContent(/(^|\D)0 h \d+ min left/);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a long register on a narrow screen', () => {
  /** Rows past the limit stay in the page, for print, and are hidden on a narrow screen. */
  const HIDDEN = '[@media_screen_and_(max-width:1023px)]:hidden';
  const open = async (language: 'en' | 'ar') => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 1199px)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    await renderApp({ path: `${base}/snags`, language });
    const title = (await heading('')).textContent;
    await screen.findByRole('list', { name: title });
    // Asked for each time: a search starts a new list.
    const rows = () => within(screen.getByRole('list', { name: title })).getAllByRole('listitem');
    return { rows, hidden: () => rows().filter((row) => row.classList.contains(HIDDEN)).length };
  };

  it('shows_twenty_rows_and_says_how_many_are_left', { timeout: 30_000 }, async () => {
    const { rows, hidden } = await open('en');
    const total = rows().length;
    expect(total).toBeGreaterThan(25);
    expect(hidden()).toBe(total - 20);

    await userEvent.click(
      screen.getByRole('button', { name: `Show more (${String(total - 20)} left)` }),
    );
    expect(hidden()).toBe(total - 40);
    expect(rows()[20]).toHaveFocus();
    expect(
      screen.getByRole('button', { name: `Show more (${String(total - 40)} left)` }),
    ).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('looks_at_every_row_when_searched', { timeout: 30_000 }, async () => {
    const { rows, hidden } = await open('en');
    const last = rows().at(-1)?.querySelector('a')?.textContent ?? '';

    await userEvent.type(screen.getByRole('searchbox'), last);
    await screen.findByText(/^1 of /);
    expect(rows()).toHaveLength(1);
    expect(hidden()).toBe(0);
    expect(screen.queryByRole('button', { name: /Show more/ })).toBeNull();
    vi.unstubAllGlobals();
  });

  it('asks_in_arabic', { timeout: 30_000 }, async () => {
    await open('ar');
    expect(screen.getByRole('button', { name: /^عرض المزيد/ })).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});
