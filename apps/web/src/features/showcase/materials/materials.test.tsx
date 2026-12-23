/** The materials area in the real app. */
import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { physicalDirectionClasses, seriousViolations } from '../../../test/axe';
import { TEST_PROJECT } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';

vi.mock('virtual:showcase', () => import('../shell'));

const base = `/projects/${TEST_PROJECT.projectId}/preview/materials`;
const as = (partyType: string) => [{ ...TEST_PROJECT, partyType }];

const open = (path: string, partyType = 'main_contractor', language: 'en' | 'ar' = 'en') =>
  renderApp({ path: `${base}/${path}`, projects: as(partyType), language });

// The first page of a run also loads its chunk and the example data.
const heading = (name: string) =>
  screen.findByRole('heading', { level: 1, name }, { timeout: 5000 });

describe('the materials area', () => {
  it.each([
    ['samples', 'Samples'],
    ['register', 'Material register'],
    ['deliveries', 'Deliveries'],
    ['stock', 'Stock on site'],
    ['long-lead', 'Long-lead items'],
    ['samples/smp-003', 'Recessed LED downlight, 3000 K, 90 mm'],
  ])('has an accessible page at %s with the preview mark', async (path, title) => {
    await open(path);

    expect(await heading(title)).toBeInTheDocument();
    expect(screen.getByText('Preview')).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
    expect(physicalDirectionClasses(document.body)).toEqual([]);
  });

  it('keeps what is not approved from the client side', async () => {
    await open('samples', 'developer');
    await heading('Samples');

    expect(screen.getByRole('link', { name: /matt grey/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Black marble/ })).not.toBeInTheDocument();
  });

  it('does not open an unapproved sample for the client side by its address', async () => {
    await open('samples/mat-005', 'developer');

    expect(await heading('Samples')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Black marble/ })).not.toBeInTheDocument();
  });

  it.each(['developer', 'lead_consultant'])('shows the %s no price', async (partyType) => {
    await open('deliveries', partyType);
    const table = await screen.findByRole('region', { name: 'Deliveries' });

    expect(within(table).queryByRole('columnheader', { name: /price/i })).not.toBeInTheDocument();
  });

  it('shows the contractor the price of what it bought', async () => {
    await open('deliveries');
    const table = await screen.findByRole('region', { name: 'Deliveries' });

    expect(within(table).getByRole('columnheader', { name: /Unit price/ })).toBeInTheDocument();
  });

  it('shows the approved and the installed side by side', async () => {
    await open('samples/smp-003');

    expect(await screen.findByText('Differs from the sample')).toBeInTheDocument();
    expect(screen.getByText('Installed on site')).toBeInTheDocument();
  });

  it('reads in Arabic, right to left', async () => {
    await open('samples', 'main_contractor', 'ar');

    expect(await heading('العينات')).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
  });
});
