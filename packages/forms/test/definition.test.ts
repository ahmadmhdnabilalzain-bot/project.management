import { describe, expect, it } from 'vitest';
import { formDefinitionSchema, lintDefinition, LINT_CODES } from '../src/index.js';
import {
  CATALOGUE,
  fieldOf,
  loadFixture,
  OPTIONS,
  sectionOf,
  validJson,
  type JsonObject,
} from './support.js';

const catalogue = { ...CATALOGUE, partyTypes: new Set([...CATALOGUE.partyTypes]) };
const lintClean = (input: unknown): string[] =>
  lintDefinition(input, { ...OPTIONS, catalogue }).issues.map((found) => found.code);

describe('golden valid definitions', () => {
  it.each(['valid-wir-rebar.json', 'valid-all-types.json'])('%s parses and lints clean', (name) => {
    const input = loadFixture(name);
    expect(formDefinitionSchema.safeParse(input).success).toBe(true);
    expect(lintClean(input)).toEqual([]);
  });

  it('uses every field type at least once across the golden definitions', () => {
    const types = new Set<string>();
    for (const name of ['valid-wir-rebar.json', 'valid-all-types.json']) {
      const definition = loadFixture(name) as { sections: { fields: { type: string }[] }[] };
      for (const section of definition.sections)
        for (const field of section.fields) types.add(field.type);
    }
    expect([...types].sort()).toEqual([
      'attachment',
      'check',
      'choice',
      'computed',
      'date',
      'datetime',
      'info',
      'location',
      'number',
      'signature',
      'text',
    ]);
  });
});

describe('invalid definitions fail the schema, not the rules', () => {
  const bad: readonly (readonly [string, (definition: JsonObject) => void, string])[] = [
    [
      'a missing Arabic title',
      (d) => {
        d.title = { en: 'Only English' };
      },
      LINT_CODES.schemaInvalid,
    ],
    [
      'an unknown field type',
      (d) => {
        fieldOf(d, 'location').type = 'rating';
      },
      LINT_CODES.schemaInvalid,
    ],
    [
      'a JSON number for a decimal',
      (d) => {
        fieldOf(d, 'bar_dia_mm').min = 6;
      },
      LINT_CODES.schemaInvalid,
    ],
    [
      'a decimal with an exponent',
      (d) => {
        fieldOf(d, 'bar_dia_mm').max = '4e1';
      },
      LINT_CODES.schemaInvalid,
    ],
    [
      'seven decimal places',
      (d) => {
        fieldOf(d, 'bar_dia_mm').min = '0.1234567';
      },
      LINT_CODES.schemaInvalid,
    ],
    [
      'an impossible civil date bound',
      (d) => {
        const f = fieldOf(d, 'lap_mm');
        f.type = 'date';
        f.min = '2026-02-30';
      },
      LINT_CODES.schemaInvalid,
    ],
    [
      'a scale of 7',
      (d) => {
        fieldOf(d, 'bar_dia_mm').scale = 7;
      },
      LINT_CODES.limitExceeded,
    ],
    [
      'no sections',
      (d) => {
        d.sections = [];
      },
      LINT_CODES.schemaInvalid,
    ],
    [
      'a section with no fields',
      (d) => {
        sectionOf(d, 'result').fields = [];
      },
      LINT_CODES.schemaInvalid,
    ],
    [
      'an empty methods list',
      (d) => {
        fieldOf(d, 'inspector_signature').methods = [];
      },
      LINT_CODES.schemaInvalid,
    ],
    [
      'a choice with no options',
      (d) => {
        fieldOf(d, 'overall_result').options = [];
      },
      LINT_CODES.schemaInvalid,
    ],
    [
      'a computed field without an expression',
      (d) => {
        delete fieldOf(d, 'total_lap_mm').expr;
      },
      LINT_CODES.schemaInvalid,
    ],
    [
      'required on a computed field',
      (d) => {
        fieldOf(d, 'total_lap_mm').required = true;
      },
      LINT_CODES.unknownProperty,
    ],
    [
      'primaryLocation on a text field',
      (d) => {
        fieldOf(d, 'member_ref').primaryLocation = true;
      },
      LINT_CODES.unknownProperty,
    ],
    [
      'an unknown top-level property',
      (d) => {
        d.colour = 'red';
      },
      LINT_CODES.unknownProperty,
    ],
    [
      'a bad permission shape',
      (d) => {
        fieldOf(d, 'inspector_signature').signerPermission = 'Inspect';
      },
      LINT_CODES.schemaInvalid,
    ],
    [
      'nested repetition shape: repeat with max 0',
      (d) => {
        (sectionOf(d, 'lap_tests').repeat as JsonObject).max = 0;
      },
      LINT_CODES.schemaInvalid,
    ],
  ];

  it.each(bad)('%s', (_name, change, code) => {
    const input = validJson();
    change(input);
    const result = lintDefinition(input, OPTIONS);
    expect(result.ok).toBe(false);
    expect(result.issues.map((found) => found.code)).toContain(code);
  });
});

describe('bounds the schema cannot express (FORM_BOUNDS_INVALID)', () => {
  const broken: readonly (readonly [string, (definition: JsonObject) => void])[] = [
    [
      'a date minimum after its maximum',
      (d) => {
        const f = fieldOf(d, 'lap_mm');
        f.type = 'date';
        delete f.unit;
        delete f.scale;
        f.min = '2026-02-01';
        f.max = '2026-01-01';
      },
    ],
    [
      'a datetime minimum after its maximum',
      (d) => {
        const f = fieldOf(d, 'lap_mm');
        f.type = 'datetime';
        delete f.unit;
        delete f.scale;
        f.min = '2026-02-01T00:00:00.000Z';
        f.max = '2026-01-01T00:00:00.000Z';
      },
    ],
    [
      'a negative minimum above a negative maximum',
      (d) => {
        const f = fieldOf(d, 'bar_dia_mm');
        f.min = '-1';
        f.max = '-2';
      },
    ],
    [
      'decimals beyond the scale',
      (d) => {
        const f = fieldOf(d, 'bar_dia_mm');
        f.scale = 1;
        f.min = '6.25';
      },
    ],
    [
      'selection bounds on a single choice',
      (d) => {
        fieldOf(d, 'overall_result').minSelected = 1;
      },
    ],
    [
      'minSelected above maxSelected',
      (d) => {
        const f = fieldOf(d, 'overall_result');
        f.multiple = true;
        f.minSelected = 2;
        f.maxSelected = 1;
      },
    ],
    [
      'maxSelected above the option count',
      (d) => {
        const f = fieldOf(d, 'overall_result');
        f.multiple = true;
        f.maxSelected = 3;
      },
    ],
    [
      'an attachment minimum above its maximum',
      (d) => {
        (sectionOf(d, 'general').fields as JsonObject[]).push({
          key: 'files',
          type: 'attachment',
          label: { en: 'Files', ar: 'ملفات' },
          accept: 'any',
          min: 3,
          max: 2,
        });
      },
    ],
    [
      'a repeat minimum above its maximum',
      (d) => {
        (sectionOf(d, 'lap_tests').repeat as JsonObject).min = 60;
      },
    ],
  ];

  it.each(broken)('%s', (_name, change) => {
    const input = validJson();
    change(input);
    const codes = lintDefinition(input, OPTIONS).issues.map((found) => found.code);
    expect(codes).toContain(LINT_CODES.boundsInvalid);
  });

  it('accepts equal bounds, and decimals within the scale', () => {
    const input = validJson();
    const field = fieldOf(input, 'bar_dia_mm');
    field.min = '10.0';
    field.max = '10.0';
    field.scale = 1;
    expect(lintDefinition(input, OPTIONS).issues).toEqual([]);
  });
});
