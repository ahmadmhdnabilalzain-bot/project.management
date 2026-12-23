/** The people pages in the real app, for each side. */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { physicalDirectionClasses, seriousViolations } from '../../../test/axe';
import { TEST_PROJECT } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';
import register from './data/register-gc-ironbark.json';
import otherRegister from './data/register-mep-palmcool.json';
import facts from './data/facts.json';

vi.mock('virtual:showcase', () => import('../shell'));

const base = `/projects/${TEST_PROJECT.projectId}/preview/people`;
const open = (page: string, partyType = 'main_contractor', language: 'en' | 'ar' = 'en') =>
  renderApp({
    path: `${base}/${page}`,
    language,
    projects: [{ ...TEST_PROJECT, partyType }],
  });
const heading = (name: string) =>
  screen.findByRole('heading', { level: 1, name }, { timeout: 5000 });

/** Every name and every document number of a person in a register. */
const workers = [...register.workers, ...otherRegister.workers];
const secrets = [
  ...workers.flatMap((worker) => [worker.name, worker.nameAr, worker.id]),
  '999-EID-001',
];
const seenOnPage = () => {
  const text = document.body.textContent;
  const links = [...document.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');
  return secrets.filter((secret) => text.includes(secret) || links.some((l) => l.includes(secret)));
};

const COUNT_PAGES = [
  ['workforce', 'Workforce'],
  ['companies', 'Company papers'],
  ['team', 'Our staff'],
  ['organisation', 'Organisation chart'],
] as const;

describe.each(['developer', 'lead_consultant'])('what a %s reads about people', (partyType) => {
  it.each(COUNT_PAGES)('shows_%s_without_a_worker_in_it', async (page, title) => {
    await open(page, partyType);

    expect(await heading(title)).toBeInTheDocument();
    expect(screen.getByText('Preview')).toBeInTheDocument();
    expect(seenOnPage()).toEqual([]);
    expect(await seriousViolations()).toEqual([]);
    expect(physicalDirectionClasses(document.body)).toEqual([]);
  });

  it.each(['workers', 'workers/wrk-001', 'attendance', 'expiry'])(
    'answers_not_found_at_%s',
    async (page) => {
      await open(page, partyType);

      expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Workers' })).toBeNull();
    },
  );
});

describe('the developer and company papers', () => {
  it('reads_every_company_s_state_and_only_its_own_numbers', async () => {
    await open('companies', 'developer');
    await heading('Company papers');

    const text = document.body.textContent;
    expect(text).toContain('999-TRADE-001');
    // Numbers of another company's papers stay with it.
    expect(text).not.toContain('999-TRADE-003');
    expect(screen.getAllByText('Kept by the company').length).toBeGreaterThan(5);
  });
});

describe('the lapsed workmen compensation', () => {
  it.each(['developer', 'main_contractor'])(
    'shows_to_a_%s_as_expired_with_the_renewal_asked_for',
    async (partyType) => {
      await open('companies?q=Ironbark', partyType);
      await heading('Company papers');

      const row = screen.getByText('Workers’ compensation insurance').closest('tr');
      expect(row).toHaveTextContent('Expired');
      expect(row).toHaveTextContent('Renewal asked for on');
    },
  );
});

describe('what the main contractor works from', () => {
  it.each([
    ['workers', 'Workers'],
    ['workers/wrk-001', register.workers[0]?.name ?? ''],
    ['attendance', 'Attendance today'],
    ['expiry', 'Expiry and renewals'],
    ['team', 'Our staff'],
    ['team/pos-gc-director', 'x'],
    ['workforce', 'Workforce'],
    ['companies', 'Company papers'],
    ['organisation', 'Organisation chart'],
  ])('opens_%s', async (page, title) => {
    await open(page);

    const found = await screen.findByRole('heading', { level: 1 }, { timeout: 5000 });
    if (title !== 'x') expect(found).toHaveTextContent(title);
    expect(await seriousViolations()).toEqual([]);
    expect(physicalDirectionClasses(document.body)).toEqual([]);
  });

  it('shows_a_worker_s_specimen_card_and_documents', async () => {
    await open('workers/wrk-001');
    await heading(register.workers[0]?.name ?? '');

    expect(screen.getByText('SPECIMEN')).toBeInTheDocument();
    expect(screen.getAllByText('999-EID-001').length).toBeGreaterThan(0);
  });

  it('does_not_hold_the_other_contractor_s_workers', async () => {
    await open('workers');
    await heading('Workers');

    const text = document.body.textContent;
    expect(otherRegister.workers.filter((w) => text.includes(w.name))).toEqual([]);
  });
});

describe('the people pages in Arabic', () => {
  it.each(['workforce', 'companies', 'team', 'organisation', 'workers', 'attendance', 'expiry'])(
    'has_words_for_everything_on_%s',
    async (page) => {
      await open(page, 'main_contractor', 'ar');
      await screen.findByRole('heading', { level: 1 }, { timeout: 5000 });

      expect(document.documentElement.dir).toBe('rtl');
      // A key without words shows as itself.
      expect(document.body.textContent).not.toMatch(
        /\b(common|docType|state|party|side|person|attendance|workforce|expiry|band|pro)\.[A-Za-z_-]+/,
      );
    },
  );

  it('keeps_the_company_ids_of_the_data_out_of_the_page', async () => {
    await open('workforce', 'developer', 'ar');
    await screen.findByRole('heading', { level: 1 }, { timeout: 5000 });

    const text = document.body.textContent;
    expect(facts.companies.filter((company) => text.includes(company.id))).toEqual([]);
  });
});
