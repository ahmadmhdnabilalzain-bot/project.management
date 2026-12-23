/** The money pages in the real app: each renders for a party that may open it. */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { physicalDirectionClasses, seriousViolations } from '../../../test/axe';
import { TEST_PROJECT } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';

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
    ['orders/po-003', 'Concrete blockwork units'],
    ['orders/inv-002-2', '999-INV-002-2'],
  ])('opens_%s_without_serious_faults', async (path, heading) => {
    await renderApp({ path: `${base}/${path}` });

    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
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
