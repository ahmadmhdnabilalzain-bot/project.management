import { PERMISSIONS } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { WIDGET_CATALOGUE } from './catalogue.js';
import { COMMERCIAL_AUDIENCE, type CommercialAudience } from './commercial-audience.js';
import { type LintOptions } from './lint.js';
import { DASHBOARD_PARTY_TYPES } from './parties.js';
import { createWidgetRegistry, WidgetRegistryError } from './registry.js';
import { widgetParamsSchema, type WidgetDefinition } from './widget-definition.js';

const OPTIONS: LintOptions = { permissions: new Set<string>(PERMISSIONS) };

const EXPECTED_IDS = [
  ...Array.from({ length: 45 }, (_, index) => `W${String(index + 1).padStart(2, '0')}`),
].filter((id) => !['W16', 'W25', 'W26', 'W31'].includes(id));
// W46 and W47 are designed and not built; W48 is client decisions.
EXPECTED_IDS.push('W48');

const audienceWith = (widgetId: string, parties: readonly string[]): CommercialAudience =>
  ({ ...COMMERCIAL_AUDIENCE, [widgetId]: parties }) as CommercialAudience;

function first(): WidgetDefinition {
  const widget = WIDGET_CATALOGUE[0];
  if (widget === undefined) throw new Error('The catalogue is empty.');
  return widget;
}

describe('the shipped catalogue', () => {
  it('registers_without_a_violation', () => {
    expect(createWidgetRegistry(WIDGET_CATALOGUE, OPTIONS).size).toBe(WIDGET_CATALOGUE.length);
  });

  it('holds_exactly_the_ids_of_design_2_3_and_leaves_W16_W25_W26_and_W31_unused', () => {
    expect(WIDGET_CATALOGUE.map((widget) => widget.id)).toEqual(EXPECTED_IDS);
  });

  it('gives_every_widget_the_shared_allow_listed_params', () => {
    expect(WIDGET_CATALOGUE.every((widget) => widget.paramsSchema === widgetParamsSchema)).toBe(
      true,
    );
  });

  it('keeps_S2_money_out_of_every_non_CON_result', () => {
    for (const widget of WIDGET_CATALOGUE.filter(({ scopeClass }) => scopeClass !== 'CON')) {
      const hasMoney = JSON.stringify(widget.resultSchema.toJSONSchema()).includes('amountMinor');
      expect(hasMoney, widget.id).toBe(false);
    }
  });

  it('has_an_audience_entry_for_every_CON_widget_and_for_no_other', () => {
    const conIds = WIDGET_CATALOGUE.filter(({ scopeClass }) => scopeClass === 'CON').map(
      ({ id }) => id,
    );
    expect(Object.keys(COMMERCIAL_AUDIENCE).sort()).toEqual([...conIds].sort());
  });

  it('never_lists_a_party_outside_the_party_catalogue', () => {
    const known = new Set<string>(DASHBOARD_PARTY_TYPES);
    for (const parties of Object.values(COMMERCIAL_AUDIENCE)) {
      expect(parties.every((party) => known.has(party))).toBe(true);
    }
  });

  it('shows_no_commercial_widget_to_the_design_and_supervision_consultants', () => {
    const forbidden = ['lead_consultant', 'supervision_consultant', 'design_subconsultant'];
    for (const parties of Object.values(COMMERCIAL_AUDIENCE)) {
      expect(parties.some((party) => forbidden.includes(party))).toBe(false);
    }
  });

  it('gives_the_owner_main_contract_variations_but_not_the_subcontract_status_table', () => {
    expect(COMMERCIAL_AUDIENCE['W15']).toContain('developer');
    expect(COMMERCIAL_AUDIENCE['W18']).not.toContain('developer');
  });
});

describe('createWidgetRegistry', () => {
  it('looks_a_widget_up_by_id_and_returns_undefined_for_an_unknown_id', () => {
    const registry = createWidgetRegistry(WIDGET_CATALOGUE, OPTIONS);
    expect(registry.get('W05')?.title.en).toBe('Open RFIs');
    expect(registry.get('W16')).toBeUndefined();
  });

  it('fails_fast_on_a_duplicate_id_and_names_the_id', () => {
    const duplicated = [...WIDGET_CATALOGUE, first()];
    expect(() => createWidgetRegistry(duplicated, OPTIONS)).toThrow(WidgetRegistryError);
    expect(() => createWidgetRegistry(duplicated, OPTIONS)).toThrow(/WIDGET_ID_DUPLICATE W01/);
  });

  it('fails_fast_when_a_permission_is_missing_from_the_catalogue', () => {
    const options = { permissions: new Set<string>(PERMISSIONS.filter((p) => p !== 'rfi:view')) };
    expect(() => createWidgetRegistry(WIDGET_CATALOGUE, options)).toThrow(/PERMISSION_UNKNOWN W05/);
  });

  it('fails_fast_when_an_unknown_party_enters_the_commercial_audience', () => {
    const commercialAudience = audienceWith('W13', ['developer', 'landlord']);
    const failure = (() => {
      try {
        createWidgetRegistry(WIDGET_CATALOGUE, { ...OPTIONS, commercialAudience });
      } catch (error) {
        return error;
      }
      return undefined;
    })();
    expect(failure).toBeInstanceOf(WidgetRegistryError);
    expect((failure as WidgetRegistryError).violations).toMatchObject([
      { code: 'COMMERCIAL_PARTY_UNKNOWN', widgetId: 'W13' },
    ]);
    expect((failure as WidgetRegistryError).code).toBe('WIDGET_REGISTRY_INVALID');
  });

  it('fails_fast_when_a_consultant_is_given_a_commercial_widget', () => {
    const commercialAudience = audienceWith('W15', ['developer', 'lead_consultant']);
    expect(() =>
      createWidgetRegistry(WIDGET_CATALOGUE, { ...OPTIONS, commercialAudience }),
    ).toThrow(/COMMERCIAL_PARTY_FORBIDDEN W15/);
  });

  it('does_not_let_a_caller_change_the_list_it_gets_back', () => {
    const registry = createWidgetRegistry(WIDGET_CATALOGUE, OPTIONS);
    expect(Object.isFrozen(registry.list())).toBe(true);
  });
});

describe('widgetParamsSchema', () => {
  it('accepts_a_range_of_24_months_and_no_filter', () => {
    expect(
      widgetParamsSchema.safeParse({ dateFrom: '2025-01-01', dateTo: '2026-12-31' }).success,
    ).toBe(true);
    expect(widgetParamsSchema.safeParse({}).success).toBe(true);
  });

  it.each([
    ['a_range_over_24_months', { dateFrom: '2024-01-01', dateTo: '2026-12-31' }],
    ['an_inverted_range', { dateFrom: '2026-02-01', dateTo: '2026-01-01' }],
    ['a_half_range', { dateFrom: '2026-01-01' }],
    ['an_unknown_parameter', { dateFrom: '2026-01-01', dateTo: '2026-02-01', projectId: 'x' }],
    ['a_bad_location_id', { locationNodeId: 'not-a-uuid' }],
  ])('rejects_%s', (_name, input) => {
    expect(widgetParamsSchema.safeParse(input).success).toBe(false);
  });
});
