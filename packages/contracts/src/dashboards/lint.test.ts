import { PERMISSIONS } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { COMMERCIAL_AUDIENCE, type CommercialAudience } from './commercial-audience.js';
import { lintWidgetCatalogue, type LintCode, type LintOptions } from './lint.js';
import { annotate } from './sensitivity.js';
import { type WidgetDefinition, widgetParamsSchema } from './widget-definition.js';

const OPTIONS: LintOptions = { permissions: new Set<string>(PERMISSIONS) };
const s0 = <T extends z.ZodType>(schema: T): T => annotate(schema, { sensitivity: 'S0' });
const s1 = <T extends z.ZodType>(schema: T): T => annotate(schema, { sensitivity: 'S1' });

/** A valid WSH widget to mutate. Built by hand so a test does not depend on the catalogue. */
function base(overrides: Partial<WidgetDefinition> = {}): WidgetDefinition {
  return {
    id: 'W90',
    version: 1,
    class: 'tile',
    dataClass: 'L',
    requires: { allOf: ['rfi:view'] },
    paramsSchema: widgetParamsSchema,
    resultSchema: z.strictObject({ openCount: s1(z.number().int()), label: s0(z.string()) }),
    freshness: 'live',
    provider: { module: 'test', port: 'TestPort' },
    scopeClass: 'WSH',
    a8: 'split',
    availableFrom: 'R1',
    title: { en: 'Test', ar: 'اختبار' },
    ...overrides,
  };
}

/** A mutated audience. Party names are plain strings so a test can inject an unknown one. */
const audienceWith = (widgetId: string, parties: readonly string[]): CommercialAudience =>
  ({ ...COMMERCIAL_AUDIENCE, [widgetId]: parties }) as CommercialAudience;

const con = (overrides: Partial<WidgetDefinition> = {}): WidgetDefinition =>
  base({
    id: 'W91',
    scopeClass: 'CON',
    resultSchema: z.strictObject({
      amountMinor: annotate(z.number().int(), { sensitivity: 'S2' }),
    }),
    ...overrides,
  });

function codes(
  definitions: readonly WidgetDefinition[],
  options: LintOptions = OPTIONS,
): LintCode[] {
  return lintWidgetCatalogue(definitions, options).map((violation) => violation.code);
}

describe('lintWidgetCatalogue', () => {
  it('accepts_a_valid_widget', () => {
    expect(codes([base()])).toEqual([]);
  });

  it('rejects_a_duplicate_id', () => {
    expect(codes([base(), base()])).toEqual(['WIDGET_ID_DUPLICATE']);
  });

  it.each(['W1', 'w01', 'W001', 'X01', ''])('rejects_the_invalid_id_%s', (id) => {
    expect(codes([base({ id })])).toContain('WIDGET_ID_INVALID');
  });

  it('rejects_an_empty_title', () => {
    expect(codes([base({ title: { en: ' ', ar: 'x' } })])).toContain('WIDGET_TITLE_INVALID');
  });

  describe('permissions', () => {
    it('rejects_a_permission_missing_from_the_catalogue', () => {
      expect(codes([base({ requires: { allOf: ['rfi:vew'] } })])).toEqual(['PERMISSION_UNKNOWN']);
    });

    it('rejects_an_unknown_permission_in_anyOf', () => {
      expect(codes([base({ requires: { allOf: [], anyOf: ['rfi:view', 'nope:view'] } })])).toEqual([
        'PERMISSION_UNKNOWN',
      ]);
    });

    it('rejects_a_widget_with_no_permission', () => {
      expect(codes([base({ requires: { allOf: [] } })])).toEqual(['REQUIRES_EMPTY']);
    });

    it('rejects_a_permission_listed_in_both_allOf_and_anyOf', () => {
      expect(codes([base({ requires: { allOf: ['rfi:view'], anyOf: ['rfi:view'] } })])).toEqual([
        'PERMISSION_DUPLICATE',
      ]);
    });

    it('accepts_an_anyOf_only_widget', () => {
      expect(codes([base({ requires: { allOf: [], anyOf: ['wir:view', 'mir:view'] } })])).toEqual(
        [],
      );
    });
  });

  describe('freshness and data class', () => {
    it('rejects_a_freshness_that_does_not_match_the_data_class', () => {
      expect(codes([base({ dataClass: 'R', freshness: 'live' })])).toEqual(['FRESHNESS_MISMATCH']);
    });

    it('accepts_a_read_model_widget_with_near_real_time_freshness', () => {
      expect(codes([base({ dataClass: 'R', freshness: 'near_real_time' })])).toEqual([]);
    });

    it('rejects_a_read_model_for_a_CON_widget', () => {
      const widget = con({ id: 'W15', dataClass: 'R', freshness: 'near_real_time' });
      expect(codes([widget])).toEqual(['CON_READ_MODEL_FORBIDDEN']);
    });
  });

  describe('params', () => {
    it('rejects_a_loose_params_schema', () => {
      expect(codes([base({ paramsSchema: z.object({ q: z.string() }) })])).toEqual([
        'PARAMS_NOT_STRICT',
      ]);
    });

    it('rejects_a_params_schema_that_is_not_an_object', () => {
      expect(codes([base({ paramsSchema: z.string() })])).toEqual(['PARAMS_NOT_STRICT']);
    });
  });

  describe('result schema', () => {
    it('rejects_an_unannotated_field', () => {
      const resultSchema = z.strictObject({ openCount: z.number().int() });
      const found = lintWidgetCatalogue([base({ resultSchema })], OPTIONS);
      expect(found).toMatchObject([{ code: 'RESULT_FIELD_UNANNOTATED', path: 'openCount' }]);
    });

    it('rejects_an_unannotated_field_inside_a_nested_array_of_objects', () => {
      const resultSchema = z.strictObject({
        rows: z.array(z.strictObject({ title: s0(z.string()), count: z.number() })),
      });
      const found = lintWidgetCatalogue([base({ resultSchema })], OPTIONS);
      expect(found).toMatchObject([{ code: 'RESULT_FIELD_UNANNOTATED', path: 'rows[].count' }]);
    });

    it('sees_an_annotation_on_the_inner_schema_of_an_optional_field', () => {
      const resultSchema = z.strictObject({ note: s0(z.string()).optional() });
      expect(codes([base({ resultSchema })])).toEqual([]);
    });

    it('accepts_an_annotation_on_an_optional_or_nullable_wrapper_without_recursing_forever', () => {
      const resultSchema = z.strictObject({
        a: annotate(z.number().optional(), { sensitivity: 'S1' }),
        b: annotate(z.string().nullable(), { sensitivity: 'S0' }),
        c: annotate(z.number().nullable().optional(), { sensitivity: 'S1' }),
      });
      expect(codes([base({ resultSchema })])).toEqual([]);
    });

    it('still_applies_the_leaf_rules_to_a_field_annotated_on_its_wrapper', () => {
      const resultSchema = z.strictObject({
        totalOpen: annotate(z.number().optional(), { sensitivity: 'S1' }),
        exposure: annotate(z.number().nullable(), { sensitivity: 'S2' }),
        unitRate: annotate(z.number().optional(), { sensitivity: 'S1' }),
      });
      expect(codes([base({ resultSchema })]).sort()).toEqual(
        ['RESULT_COMMERCIAL_FIELD', 'RESULT_SENSITIVITY_FORBIDDEN', 'RESULT_UNSCOPED_TOTAL'].sort(),
      );
    });

    it('reports_an_unannotated_optional_and_checks_the_object_inside_a_nullable', () => {
      const resultSchema = z.strictObject({
        plain: z.number().optional(),
        inner: z.object({ x: s0(z.string()) }).nullable(),
      });
      expect(codes([base({ resultSchema })]).sort()).toEqual([
        'RESULT_FIELD_UNANNOTATED',
        'RESULT_NOT_STRICT',
      ]);
    });

    it('rejects_a_loose_or_catchall_object_in_the_result_and_in_params', () => {
      expect(codes([base({ resultSchema: z.looseObject({ label: s0(z.string()) }) })])).toEqual([
        'RESULT_NOT_STRICT',
      ]);
      expect(
        codes([base({ resultSchema: z.object({ label: s0(z.string()) }).catchall(z.string()) })]),
      ).toEqual(['RESULT_NOT_STRICT']);
      expect(codes([base({ paramsSchema: z.looseObject({ q: z.string() }) })])).toEqual([
        'PARAMS_NOT_STRICT',
      ]);
    });

    it('checks_every_branch_of_a_union', () => {
      const resultSchema = z.strictObject({
        value: z.union([
          z.strictObject({ ok: s0(z.string()) }),
          z.strictObject({ missing: z.number(), unitPrice: s1(z.number()) }),
        ]),
      });
      expect(codes([base({ resultSchema })]).sort()).toEqual([
        'RESULT_COMMERCIAL_FIELD',
        'RESULT_FIELD_UNANNOTATED',
      ]);
    });

    it('rejects_a_field_with_an_invalid_annotation', () => {
      const resultSchema = z.strictObject({ note: z.string().meta({ sensitivity: 'S9' }) });
      expect(codes([base({ resultSchema })])).toEqual(['RESULT_FIELD_UNANNOTATED']);
    });

    it('rejects_a_loose_result_object', () => {
      const resultSchema = z.object({ label: s0(z.string()) });
      expect(codes([base({ resultSchema })])).toEqual(['RESULT_NOT_STRICT']);
    });

    it('rejects_a_construct_the_walker_cannot_read', () => {
      const resultSchema = z.strictObject({ extra: z.record(z.string(), z.string()) });
      expect(codes([base({ resultSchema })])).toEqual(['RESULT_UNSUPPORTED_SCHEMA']);
    });

    it('rejects_S2_on_a_WSH_widget', () => {
      const resultSchema = z.strictObject({
        exposure: annotate(z.number(), { sensitivity: 'S2' }),
      });
      expect(codes([base({ resultSchema })])).toEqual(['RESULT_SENSITIVITY_FORBIDDEN']);
    });

    it('accepts_S2_on_a_CON_widget', () => {
      expect(codes([con({ id: 'W15' })])).toEqual([]);
    });

    it.each([
      'totalRfis',
      'total',
      'projectTotal',
      'grandTotal',
      'overallTotal',
      'rfi_total',
      'allRecords',
      'all',
      'denominator',
      'grandtotal',
      'overalltotal',
      'projecttotal',
      'totalrfis',
    ])('rejects_the_unscoped_total_field_%s', (name) => {
      const resultSchema = z.strictObject({ [name]: s1(z.number().int()) });
      expect(codes([base({ resultSchema })])).toEqual(['RESULT_UNSCOPED_TOTAL']);
    });

    it('accepts_a_total_field_annotated_as_scoped', () => {
      const resultSchema = z.strictObject({
        totalVisible: annotate(z.number().int(), { sensitivity: 'S1', scoped: true }),
      });
      expect(codes([base({ resultSchema })])).toEqual([]);
    });

    it.each([
      'allowed',
      'subtotalOverdue',
      'totalizer',
      'totaliserReading',
      'totality',
      'overallStatus',
      'generatedAt',
      'corporate',
      'accurate',
      'separate',
    ])('does_not_flag_the_ordinary_field_%s', (name) => {
      const resultSchema = z.strictObject({ [name]: s0(z.string()) });
      expect(codes([base({ resultSchema })])).toEqual([]);
    });

    it.each(['amountMinor', 'unitRate', 'contractPrice', 'currency', 'costToDate', 'margin'])(
      'rejects_the_commercial_field_%s_on_a_WSH_widget',
      (name) => {
        const resultSchema = z.strictObject({ [name]: s1(z.number()) });
        expect(codes([base({ resultSchema })])).toEqual(['RESULT_COMMERCIAL_FIELD']);
      },
    );

    it('accepts_the_hasCost_flag_on_a_WSH_widget', () => {
      const resultSchema = z.strictObject({ hasCost: s0(z.boolean()) });
      expect(codes([base({ resultSchema })])).toEqual([]);
    });
  });

  describe('commercial audience', () => {
    it('rejects_a_CON_widget_with_no_audience_entry', () => {
      expect(codes([con({ id: 'W92' })])).toEqual(['COMMERCIAL_AUDIENCE_MISSING']);
    });

    it('rejects_an_audience_entry_for_a_non_CON_widget', () => {
      const options = { ...OPTIONS, commercialAudience: audienceWith('W90', ['developer']) };
      expect(codes([base()], options)).toEqual(['COMMERCIAL_AUDIENCE_UNEXPECTED']);
    });

    it('rejects_a_party_that_is_not_in_the_party_catalogue', () => {
      const options = {
        ...OPTIONS,
        commercialAudience: audienceWith('W15', ['developer', 'landlord']),
      };
      expect(codes([con({ id: 'W15' })], options)).toEqual(['COMMERCIAL_PARTY_UNKNOWN']);
    });

    it.each(['lead_consultant', 'supervision_consultant', 'design_subconsultant'] as const)(
      'rejects_the_consultant_%s_on_any_CON_widget',
      (party) => {
        const options = {
          ...OPTIONS,
          commercialAudience: audienceWith('W15', ['developer', party]),
        };
        expect(codes([con({ id: 'W15' })], options)).toEqual(['COMMERCIAL_PARTY_FORBIDDEN']);
      },
    );

    it.each(['developer', 'pmc', 'cost_consultant'] as const)(
      'rejects_the_owner_side_party_%s_on_the_subcontract_status_widget',
      (party) => {
        const options = {
          ...OPTIONS,
          commercialAudience: audienceWith('W18', ['main_contractor', party]),
        };
        expect(codes([con({ id: 'W18' })], options)).toEqual(['COMMERCIAL_PARTY_FORBIDDEN']);
      },
    );

    it('accepts_the_owner_side_party_on_the_main_contract_variations_widget', () => {
      expect(codes([con({ id: 'W15' })])).toEqual([]);
    });
  });

  it('reports_every_violation_at_once', () => {
    const resultSchema = z.object({ totalRfis: z.number() });
    const widget = base({ requires: { allOf: ['rfi:vew'] }, resultSchema });
    expect(codes([widget]).sort()).toEqual(
      [
        'PERMISSION_UNKNOWN',
        'RESULT_FIELD_UNANNOTATED',
        'RESULT_NOT_STRICT',
        'RESULT_UNSCOPED_TOTAL',
      ].sort(),
    );
  });
});
