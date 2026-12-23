/** Each communication page in the real app: it opens, names itself and passes axe. */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { physicalDirectionClasses, seriousViolations } from '../../../test/axe';
import { TEST_PROJECT } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';
import type * as Areas from '../areas';

vi.mock('virtual:showcase', () => import('../shell'));
vi.mock('../areas', async (original) => {
  const { area } = await import('./area');
  const real = await original<typeof Areas>();
  return { ...real, AREAS: [area] };
});

// The first test of a run also loads the modules.
const base = `/projects/${TEST_PROJECT.projectId}/preview/communication`;
const asParty = (partyType: string) => [{ ...TEST_PROJECT, partyType }];

const pages = [
  ['minutes', 'Weekly meeting minutes'],
  ['actions', 'Actions register'],
  ['sent', 'Sent to subcontractors'],
  ['rfis', 'Requests for information'],
  ['transmittals', 'Transmittals'],
  ['letters', 'Letters and notices'],
  ['decisions', 'Client decisions'],
  ['handover', 'Handover'],
  ['calendar', 'Project calendar'],
] as const;

const records = [
  'minutes/mtg-013',
  'minutes/mtg-017',
  'actions/ACT-LH-207',
  'sent/sms-001',
  'rfis/rfi-001',
  'transmittals/tmt-001',
  'letters/ltr-001',
  'decisions/dec-001',
];

describe.each(['developer', 'lead_consultant'])('the communication pages of a %s', (party) => {
  it.each(pages)('opens_%s', async (slug, title) => {
    await renderApp({ path: `${base}/${slug}`, projects: asParty(party) });

    expect(
      await screen.findByRole('heading', { level: 1, name: title }, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
    expect(physicalDirectionClasses(document.body)).toEqual([]);
  });
});

describe('the records', () => {
  it.each(records)('opens_%s', async (path) => {
    await renderApp({ path: `${base}/${path}` });

    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Page not found' })).toBeNull();
    expect(await seriousViolations()).toEqual([]);
  });

  it('keeps_a_subcontractor_contact_from_the_client', async () => {
    await renderApp({ path: `${base}/sent/sms-001`, projects: asParty('developer') });

    await screen.findByRole('heading', { level: 1 });
    expect(document.body.textContent).not.toContain('example.com');
  });

  it('reads_the_minutes_in_arabic', async () => {
    await renderApp({ path: `${base}/minutes/mtg-013`, language: 'ar' });

    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
  });
});
