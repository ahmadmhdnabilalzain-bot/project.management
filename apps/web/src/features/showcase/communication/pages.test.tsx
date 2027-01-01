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

describe('the calendar', () => {
  it('links_each_inspection_and_delivery_to_its_record', async () => {
    await renderApp({ path: `${base}/calendar`, projects: asParty('developer') });
    await screen.findByRole('heading', { level: 1, name: 'Project calendar' });

    const targets = (await screen.findAllByRole('link')).map((a) => a.getAttribute('href') ?? '');
    expect(targets.some((href) => href.includes('quality-safety/inspections/'))).toBe(true);
    expect(targets.some((href) => href.endsWith('materials/deliveries'))).toBe(true);
  });
});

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

  // Both tests hold the clock: what is checked today depends on whether today is a working day.
  it.each([
    ['lists_what_is_checked_today_first', '2026-12-24', ['ACT-LH-202', 'ACT-LH-210']],
    ['lists_what_is_late_first_on_a_day_off', '2026-12-27', ['ACT-LH-203', 'ACT-LH-204']],
  ])('%s', async (_name, today, first) => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(new Date(`${today}T09:00:00+04:00`));
    try {
      await renderApp({ path: `${base}/actions` });

      await screen.findByRole('heading', { level: 1 });
      const links = screen.getAllByRole('link', { name: /^ACT-LH-/ });
      expect(links.slice(0, 2).map((link) => link.textContent)).toEqual(first);
    } finally {
      vi.useRealTimers();
    }
  });

  it('names_the_consultant_and_the_reason_on_the_printed_answer', async () => {
    await renderApp({ path: `${base}/sent/sms-004` });

    await screen.findByRole('heading', { level: 1 });
    const sheet = document.querySelector('.print-sheet')?.textContent;
    expect(sheet).toContain('Larkspur Heights Tower');
    expect(sheet).toContain('Design manager of the lead consultant');
    expect(sheet).toContain('has no test report');
    expect(sheet).not.toContain('No comments');
  });

  it('links_the_files_that_were_sent_not_only_their_names', async () => {
    await renderApp({ path: `${base}/sent/sms-006` });

    const sheet = await screen.findByRole('link', { name: /review sheet\.pdf/i });
    expect(sheet.getAttribute('href')).toContain('/communication/sent/sms-006/review-sheet');
    expect(screen.getByRole('link', { name: /SUB-LH-MAS-007 ·/ })).toBeInTheDocument();
  });

  it('shows_the_actions_of_the_meetings_on_the_project_home', async () => {
    await renderApp({
      path: `/projects/${TEST_PROJECT.projectId}`,
      projects: asParty('lead_consultant'),
    });

    expect(await screen.findByRole('heading', { name: 'From meetings' })).toBeInTheDocument();
  });

  it('names_the_authority_requirements_still_missing', async () => {
    await renderApp({ path: `${base}/handover` });

    expect(await screen.findByText('Building completion certificate')).toBeInTheDocument();
  });

  it('reads_the_minutes_in_arabic', async () => {
    await renderApp({ path: `${base}/minutes/mtg-013`, language: 'ar' });

    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
  });
});
