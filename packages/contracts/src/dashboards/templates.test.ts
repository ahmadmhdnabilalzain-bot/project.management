import { describe, expect, it } from 'vitest';
import { PARTY_TYPE_CATALOGUE, PARTY_TYPES } from '../tenancy/party-catalogue.js';
import { WIDGET_CATALOGUE } from './catalogue.js';
import { COMMERCIAL_AUDIENCE, COMMERCIAL_FORBIDDEN_PARTIES } from './commercial-audience.js';
import { DASHBOARD_PARTY_TYPES, type DashboardPartyType } from './parties.js';
import { DASHBOARD_TEMPLATES, MAX_TEMPLATE_WIDGETS } from './templates.js';

const templates = Object.entries(DASHBOARD_TEMPLATES) as [DashboardPartyType, readonly string[]][];

describe('the default dashboards', () => {
  it('has one for every party that signs in during R1 (PARTIES.md 1.2)', () => {
    expect(templates.map(([party]) => party).sort()).toEqual(
      [
        'cost_consultant',
        'design_subconsultant',
        'developer',
        'enabling_contractor',
        'lead_consultant',
        'main_contractor',
        'mep_consultant',
        'pmc',
        'supervision_consultant',
      ].sort(),
    );
  });

  it('has none for a party that cannot sign in', () => {
    const recordOnly = PARTY_TYPES.filter(
      (party) => !PARTY_TYPE_CATALOGUE[party].accessModes.includes('user' as never),
    );

    expect(recordOnly.filter((party) => party in DASHBOARD_TEMPLATES)).toEqual([]);
  });

  it.each(templates)(
    'lists for %s only catalogue widgets, each once, inside the limit',
    (_, ids) => {
      const known = new Set(WIDGET_CATALOGUE.map((widget) => widget.id));

      expect(ids.filter((id) => !known.has(id))).toEqual([]);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.length).toBeLessThanOrEqual(MAX_TEMPLATE_WIDGETS);
    },
  );

  it.each(templates)('lists for %s no money widget outside its audience', (party, ids) => {
    const closed = ids.filter((id) => {
      const audience = COMMERCIAL_AUDIENCE[id];
      return audience !== undefined && !audience.includes(party);
    });

    expect(closed).toEqual([]);
  });

  it('opens every template with My Work', () => {
    expect(templates.filter(([, ids]) => ids[0] !== 'W01')).toEqual([]);
  });

  it('keeps contract money from the four consultants whose role never has it (design §2.4)', () => {
    expect([...COMMERCIAL_FORBIDDEN_PARTIES].sort()).toEqual([
      'design_subconsultant',
      'lead_consultant',
      'mep_consultant',
      'supervision_consultant',
    ]);
  });

  it('gives the main contractor its widgets in this order', () => {
    expect(DASHBOARD_TEMPLATES.main_contractor).toEqual([
      'W01',
      'W02',
      'W03',
      'W05',
      'W06',
      'W07',
      'W08',
      'W10',
      'W19',
      'W33',
      'W12',
      'W34',
      'W35',
      'W38',
      'W39',
      'W22',
      'W15',
      'W40',
      'W44',
      'W45',
      'W14',
      'W17',
      'W18',
      'W20',
      'W30',
    ]);
  });

  it('names only parties the dashboards know', () => {
    const known: readonly string[] = DASHBOARD_PARTY_TYPES;

    expect(templates.filter(([party]) => !known.includes(party))).toEqual([]);
  });
});
