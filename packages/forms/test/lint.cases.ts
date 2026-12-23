import { LINT_CODES } from '../src/index.js';
import { addField, earlier, label, mutate, type LintCase } from './lint.cases.helpers.js';
import { fieldOf, OPTIONS, validJson, type JsonObject } from './support.js';

/** Schema, key, lineage, text and expression cases. */
export const DEFINITION_CASES: readonly LintCase[] = [
  {
    code: LINT_CODES.schemaInvalid,
    name: 'a definition key with capitals',
    path: ['key'],
    build: () =>
      mutate((d) => {
        d.key = 'Quality WIR';
      }),
  },
  {
    code: LINT_CODES.schemaVersionUnsupported,
    name: 'a schema number the engine does not read',
    path: ['schema'],
    build: () =>
      mutate((d) => {
        d.schema = 2;
      }),
  },
  {
    code: LINT_CODES.limitExceeded,
    name: 'a label of 201 characters',
    path: ['title', 'en'],
    build: () =>
      mutate((d) => {
        d.title = label('x'.repeat(201));
      }),
  },
  {
    code: LINT_CODES.expressionReadsSignature,
    name: 'a condition on a signature',
    build: () =>
      mutate((d) => {
        fieldOf(d, 'location').visibleWhen = 'is_answered(inspector_signature)';
      }),
  },
  {
    code: LINT_CODES.unknownProperty,
    name: 'an unknown field attribute',
    build: () =>
      mutate((d) => {
        fieldOf(d, 'location').colour = 'red';
      }),
  },
  {
    code: LINT_CODES.keyDuplicate,
    name: 'two fields with one key',
    build: () =>
      mutate((d) => {
        addField(d, 'general', { key: 'cover_ok', type: 'text', label: label('Again') });
      }),
  },
  {
    code: LINT_CODES.keyReserved,
    name: 'a field named after a function',
    build: () =>
      mutate((d) => {
        addField(d, 'general', { key: 'sum', type: 'text', label: label('Sum') });
      }),
  },
  {
    code: LINT_CODES.optionKeyDuplicate,
    name: 'an option key used twice',
    build: () =>
      mutate((d) => {
        (fieldOf(d, 'overall_result').options as JsonObject[]).push({
          key: 'approved',
          label: label('Again'),
        });
      }),
  },
  {
    code: LINT_CODES.lineageTypeChanged,
    name: 'a key whose type changed since version 1',
    path: ['sections', 0, 'fields', 2, 'key'],
    build: () => ({
      input: validJson(),
      options: {
        ...OPTIONS,
        earlierVersions: [
          earlier((d) => {
            const f = fieldOf(d, 'bar_dia_mm');
            f.type = 'text';
            delete f.unit;
            delete f.scale;
            delete f.min;
            delete f.max;
          }),
        ],
      },
    }),
  },
  {
    code: LINT_CODES.lineageTypeChanged,
    name: 'a number whose unit changed since version 1',
    path: ['sections', 0, 'fields', 2, 'key'],
    build: () => ({
      input: validJson(),
      options: {
        ...OPTIONS,
        earlierVersions: [
          earlier((d) => {
            fieldOf(d, 'bar_dia_mm').unit = 'm';
          }),
        ],
      },
    }),
  },
  {
    code: LINT_CODES.lineageOptionRemoved,
    name: 'an option removed instead of retired',
    build: () => ({
      input: validJson(),
      options: {
        ...OPTIONS,
        earlierVersions: [
          earlier((d) => {
            (fieldOf(d, 'overall_result').options as JsonObject[]).push({
              key: 'pending',
              label: label('Pending'),
            });
          }),
        ],
      },
    }),
  },
  {
    code: LINT_CODES.lineageKeyMismatch,
    name: 'an earlier version of another definition',
    build: () => ({
      input: validJson(),
      options: {
        ...OPTIONS,
        earlierVersions: [
          earlier((d) => {
            d.key = 'quality.other';
          }),
        ],
      },
    }),
  },
  {
    code: LINT_CODES.textBlank,
    name: 'a blank Arabic title',
    path: ['title', 'ar'],
    build: () =>
      mutate((d) => {
        d.title = label('Title', '   ');
      }),
  },
  {
    code: LINT_CODES.bidiControl,
    name: 'a right-to-left override in a label',
    build: () =>
      mutate((d) => {
        d.title = label('Safe ‮gnp.exe');
      }),
  },
  {
    code: LINT_CODES.textNotNfc,
    name: 'a decomposed accent in a label',
    build: () =>
      mutate((d) => {
        d.title = label('Café');
      }),
  },
  {
    code: LINT_CODES.textControlCharacter,
    name: 'a bell character in a label',
    build: () =>
      mutate((d) => {
        d.title = label('Bell\u0007');
      }),
  },
  {
    code: LINT_CODES.textMalformed,
    name: 'a lone surrogate in a label',
    build: () =>
      mutate((d) => {
        d.title = label('Half \uD800');
      }),
  },
  {
    code: LINT_CODES.expressionInvalid,
    name: 'a member-access attack in visibleWhen',
    path: ['sections', 0, 'fields', 2, 'visibleWhen'],
    build: () =>
      mutate((d) => {
        fieldOf(d, 'bar_dia_mm').visibleWhen = "constructor.constructor('return process')()";
      }),
  },
  {
    code: LINT_CODES.expressionNotBoolean,
    name: 'a numeric condition',
    build: () =>
      mutate((d) => {
        fieldOf(d, 'bar_dia_mm').visibleWhen = '1 + 1';
      }),
  },
  {
    code: LINT_CODES.computedTypeMismatch,
    name: 'a computed text field with a numeric expression',
    build: () =>
      mutate((d) => {
        fieldOf(d, 'total_lap_mm').result = 'text';
      }),
  },
  {
    code: LINT_CODES.computedCycle,
    name: 'two computed fields that depend on each other',
    build: () =>
      mutate((d) => {
        fieldOf(d, 'total_lap_mm').expr = 'other_total + 1';
        addField(d, 'result', {
          key: 'other_total',
          type: 'computed',
          result: 'number',
          expr: 'total_lap_mm + 1',
          label: label('Other'),
        });
      }),
  },
];
