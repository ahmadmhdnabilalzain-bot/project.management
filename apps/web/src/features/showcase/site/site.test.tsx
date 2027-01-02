/** The site pages in both languages: they open, they pass axe and they keep the showcase rules. */
import workersSeed from 'demo-seed:06-provisional-organisation.yaml';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { physicalDirectionClasses, seriousViolations } from '../../../test/axe';
import { TEST_PROJECT } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';
import { LEVELS } from './model/building';

vi.mock('virtual:showcase', () => import('../shell'));

const base = `/projects/${TEST_PROJECT.projectId}/preview/site`;
const PAGES = [
  ['programme', 'Programme'],
  ['programme?view=table', 'Programme'],
  ['programme/bla-009', 'Glazing and sealing, closing the enclosure'],
  ['progress', 'Progress by floor'],
  ['reports', 'Daily site reports'],
  ['reports/dsr-028', 'Daily site report DSR-LH-0377'],
  ['plant', 'Plant and equipment'],
  ['plant/eqp-005', undefined],
  ['weather', 'Site weather'],
] as const;

const workerNames = (
  workersSeed as { provisional_organisation: { workers: { person: string }[] } }
).provisional_organisation.workers.map((w) => w.person);

async function open(path: string, language: 'en' | 'ar' = 'en') {
  await renderApp({
    path: `${base}/${path}`,
    language,
    projects: [{ ...TEST_PROJECT, partyType: 'lead_consultant' }],
  });
  await screen.findByRole('heading', { level: 1 }, { timeout: 15_000 });
}

describe('the site area', () => {
  // The whole Gantt chart is slow to check in jsdom.
  it.each(PAGES)('opens_%s_and_passes_axe', { timeout: 40_000 }, async (path, heading) => {
    await open(path);
    if (heading) expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(heading);
    expect(await seriousViolations()).toEqual([]);
    expect(physicalDirectionClasses(document.body)).toEqual([]);
    // Named workers are for their own company; the site pages count them only.
    const text = document.body.textContent;
    expect(workerNames.filter((name) => text.includes(name))).toEqual([]);
    expect(text).not.toMatch(/AED|د\.إ/);
  });

  it('moves_through_the_chart_with_the_arrow_keys', { timeout: 40_000 }, async () => {
    const user = userEvent.setup();
    await open('programme');
    const chart = screen.getByRole('treegrid');
    const first = within(chart).getByRole('button', { name: /Milestones/ });
    first.focus();

    await user.keyboard('{Enter}');
    expect(first.closest('[role="row"]')).toHaveAttribute('aria-expanded', 'true');

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toHaveTextContent(/Excavation and piling complete/);
  });

  it('draws_the_building_and_opens_a_floor_with_the_keyboard', { timeout: 40_000 }, async () => {
    const user = userEvent.setup();
    await open('progress');
    const floors = within(screen.getByRole('list', { name: 'Floors' }));
    expect(floors.getAllByRole('button')).toHaveLength(14);
    const chosen = floors.getByRole('button', { pressed: true });
    chosen.focus();

    await user.keyboard('{Home}');
    expect(document.activeElement).toHaveTextContent(/^Roof/);
    expect(screen.getByRole('heading', { name: 'Work on this floor: Roof' })).toBeVisible();

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toHaveTextContent(/^Level 10/);
    for (const button of floors.getAllByRole('button')) {
      expect(button).toHaveTextContent(/Not started|Frame|Blockwork|Windows|Services|Finishes/);
    }
  });

  it('chooses_a_floor_on_the_picture_of_the_building', { timeout: 40_000 }, async () => {
    const user = userEvent.setup();
    await open('progress');
    const shapes = [...document.querySelectorAll('[data-level][data-stage]')];
    expect(shapes.map((shape) => shape.getAttribute('data-level'))).toEqual([...LEVELS]);
    const seventh = document.querySelector('[data-level="L7"]');
    if (!seventh) throw new Error('no shape for level 7');
    expect(seventh).toHaveAttribute('data-stage', 'blockwork');

    await user.click(seventh);

    const floors = within(screen.getByRole('list', { name: 'Floors' }));
    expect(floors.getByRole('button', { pressed: true })).toHaveTextContent(/^Level 7/);
    expect(screen.getByRole('heading', { name: 'Work on this floor: Level 7' })).toBeVisible();
    expect(document.querySelector('[data-chosen]')).toHaveAttribute('data-chosen', 'L7');
  });

  it('shows_the_picture_of_a_daily_report_with_its_floor_and_number', async () => {
    await open('reports/dsr-021');
    expect(
      screen.getByRole('button', {
        name: /Illustration: corridor ceiling with the services\. Level 7, .*DSR-LH-0370/,
      }),
    ).toBeVisible();
  });

  it('wraps_the_work_lines_of_a_daily_report_inside_the_sheet', async () => {
    await open('reports/dsr-028');
    const work = screen.getByRole('columnheader', { name: 'Activity' }).closest('table');
    if (!work) throw new Error('no table of the work done');
    const links = within(work).getAllByRole('link');
    for (const link of links) expect(link).not.toHaveClass('whitespace-nowrap');
    // The words under a material's picture are the same work lines.
    const captions = screen.getAllByRole('img').flatMap((img) => {
      const next = img.nextElementSibling;
      return next?.tagName === 'P' ? [next] : [];
    });
    expect(captions.length).toBeGreaterThan(0);
    for (const caption of captions) expect(caption).not.toHaveClass('truncate');
  });

  it.each(PAGES)('opens_%s_in_arabic', async (path) => {
    await open(path, 'ar');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/[؀-ۿ]/);
    // No key is shown in place of a missing word.
    expect(document.body.textContent).not.toMatch(
      /\b(programme|activity|report|plant|weather|progress|floor|group|package|milestone|blocker|worker|cause)\.[a-zA-Z_]/,
    );
    expect(physicalDirectionClasses(document.body)).toEqual([]);
  });
});
