/** The money pages in the real app: each renders for a party that may open it. */
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { physicalDirectionClasses, seriousViolations } from '../../../test/axe';
import { TEST_PROJECT } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';
import { everything } from './money.fixture';

vi.mock('virtual:showcase', () => import('../shell'));

const base = `/projects/${TEST_PROJECT.projectId}/preview/money`;
const developer = { ...TEST_PROJECT, partyType: 'developer' };

describe('the money pages for the contractor', () => {
  it.each([
    ['claims', 'Payment claims'],
    ['variations', 'Variations'],
    ['costs', 'Cost and cash flow'],
    ['contracts', 'Contracts'],
    ['fines', 'Fines'],
    ['quantities', 'Quantities'],
    ['subcontracts', 'Subcontracts'],
    ['orders', 'Purchase orders and invoices'],
    ['bonds', 'Bonds and insurance'],
    ['claims/clm-ic-13', '999-PC-IC-13'],
    ['variations/var-002', 'Upgrade the lobby floor finish from porcelain to natural stone'],
    ['orders/po-003', 'Concrete blocks, 200 and 100 mm'],
    ['orders/inv-002-2', '999-INV-002-2'],
  ])('opens_%s_without_serious_faults', async (path, heading) => {
    await renderApp({ path: `${base}/${path}` });

    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toContain(heading);
    });
    expect(await seriousViolations()).toEqual([]);
    expect(physicalDirectionClasses(document.body)).toEqual([]);
  });
});

describe('the money pages for a consultant', () => {
  const consultant = { ...TEST_PROJECT, partyType: 'lead_consultant' };

  it('shows_the_contracts_without_a_sum', async () => {
    await renderApp({ path: `${base}/contracts`, projects: [consultant] });

    await screen.findByRole('heading', { level: 1, name: 'Contracts' });
    expect(screen.getByRole('main')).not.toHaveTextContent('84,000,000');
    expect(screen.queryByRole('link', { name: 'Budget and payment plan' })).toBeNull();
  });

  it('does_not_open_the_budget_by_address', async () => {
    await renderApp({ path: `${base}/budget`, projects: [consultant] });

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});

describe('the money pages for the developer', () => {
  it.each([
    ['budget', 'Budget and payment plan'],
    ['contracts', 'Contracts'],
    [
      'contracts/con-main',
      'Main construction contract (civil, architectural and structure package)',
    ],
    ['fines', 'Fines'],
    ['quantities', 'Quantities'],
    ['bonds', 'Bonds and insurance'],
  ])('opens_%s_without_serious_faults', async (path, heading) => {
    await renderApp({ path: `${base}/${path}`, projects: [developer] });

    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toContain(heading);
    });
    expect(await seriousViolations()).toEqual([]);
  });

  it('shows_claims_and_their_delay_without_amounts', async () => {
    await renderApp({ path: `${base}/claims`, projects: [developer] });

    await screen.findByRole('link', { name: '999-PC-IC-13' });
    expect(screen.queryByRole('columnheader', { name: /Work this month/ })).toBeNull();
    expect(screen.getByRole('main')).not.toHaveTextContent('6,600,000');
    expect(screen.queryByRole('link', { name: 'Subcontracts' })).toBeNull();
  });

  it('does_not_open_the_subcontracts_by_address', async () => {
    await renderApp({ path: `${base}/subcontracts`, projects: [developer] });

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });

  it('reads_in_arabic', async () => {
    await renderApp({ path: `${base}/claims`, projects: [developer], language: 'ar' });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'مطالبات الدفع' }),
    ).toBeInTheDocument();
  });
});

/** The figure of a tile, by its label. */
const figure = (label: string) =>
  screen.getByText(label, { selector: 'dt' }).parentElement?.querySelector('dd')?.textContent;

describe('figures on the pages', () => {
  it('keeps_the_amounts_of_a_claim_off_its_page_for_the_developer', async () => {
    await renderApp({ path: `${base}/claims/clm-ic-11`, projects: [developer] });

    await screen.findByRole('heading', { level: 1, name: '999-PC-IC-11' });
    for (const amount of ['4,320,000', '5,400,000', '40,700,000']) {
      expect(screen.getByRole('main')).not.toHaveTextContent(amount);
    }
  });

  it('counts_as_waiting_for_the_developer_only_what_waits_for_the_developer', async () => {
    await renderApp({ path: `${base}/variations`, projects: [developer] });

    await screen.findByRole('heading', { level: 1, name: 'Variations' });
    expect(figure('Awaiting the developer')).toBe('2');
    expect(figure('Under assessment')).toBe('3');
  });

  it('adds_direct_cost_into_committed_and_takes_it_from_the_budget', async () => {
    await renderApp({ path: `${base}/costs` });

    await screen.findByRole('heading', { level: 1, name: 'Cost and cash flow' });
    const lines = everything().cost_lines.filter((l) => l.contractor === 'gc-ironbark');
    const committed = lines.reduce(
      (total, l) => total + l.subcontract_aed + l.orders_aed + l.direct_aed,
      0,
    );
    const written = (value: number) => new Intl.NumberFormat('en-AE').format(value);
    expect(figure('Committed, AED')).toBe(written(committed));
    expect(figure('Not committed, AED')).toBe(written(84_000_000 - committed));
  });

  it('adds_only_the_approved_amounts_into_the_approved_value', async () => {
    await renderApp({ path: `${base}/variations` });

    await screen.findByRole('heading', { level: 1, name: 'Variations' });
    expect(figure('Approved variations, AED')).toBe('1,234,000');
  });
});

describe('the price of a variation, for each of the three parties (L-086)', () => {
  it.each([
    ['developer', true],
    ['main_contractor', true],
    ['lead_consultant', false],
    ['pmc', false],
    ['cost_consultant', false],
  ])('is_on_the_register_and_the_record_of_a_%s: %s', async (partyType, sees) => {
    const projects = [{ ...TEST_PROJECT, partyType }];
    const first = await renderApp({ path: `${base}/variations`, projects });
    await screen.findByRole('link', { name: '999-VAR-001' });
    expect(screen.getByRole('main').textContent.includes('186,000')).toBe(sees);
    first.unmount();

    await renderApp({ path: `${base}/variations/var-001`, projects });
    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByRole('main').textContent.includes('162,000')).toBe(sees);
  });
});
