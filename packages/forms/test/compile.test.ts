import { describe, expect, it } from 'vitest';
import {
  compileForm,
  createFormCompiler,
  FormDefinitionError,
  LINT_CODES,
  lintDefinition,
  parseFormLimits,
} from '../src/index.js';
import { field, formWith, OPTIONS, section, validJson } from './support.js';

const issuesOf = (input: unknown): { code: string; path: readonly (string | number)[] }[] => {
  try {
    compileForm(input);
  } catch (error) {
    if (error instanceof FormDefinitionError) return [...error.issues];
    throw error;
  }
  return [];
};

const visibilityCycle = () =>
  formWith(
    section('main', [
      field('first', 'text', { visibleWhen: "second == 'x'" }),
      field('second', 'text', { visibleWhen: "first == 'x'" }),
    ]),
  );

describe('compileForm', () => {
  it('parses_every_expression_once_and_orders_the_fields_by_dependency', () => {
    const compiled = compileForm(
      formWith(
        section('main', [
          field('doubled', 'computed', { result: 'number', expr: 'base * 2' }),
          field('base', 'number'),
        ]),
      ),
    );
    expect(compiled.order.indexOf('base')).toBeLessThan(compiled.order.indexOf('doubled'));
    expect(compiled.expressions.size).toBe(1);
  });

  it('refuses_a_document_that_is_not_a_definition_with_a_path_and_a_code', () => {
    const broken = validJson();
    broken.title = { en: 'Only English' };
    expect(issuesOf(broken)).toEqual([
      expect.objectContaining({ code: LINT_CODES.schemaInvalid, path: ['title', 'ar'] }),
    ]);
  });

  it('refuses_duplicate_keys_and_bad_expressions', () => {
    const duplicate = formWith(section('main', [field('a', 'text'), field('a', 'number')]));
    expect(issuesOf(duplicate).map((found) => found.code)).toContain(LINT_CODES.keyDuplicate);
    const unknown = formWith(section('main', [field('a', 'text', { visibleWhen: 'ghost' })]));
    expect(issuesOf(unknown).map((found) => found.code)).toEqual([LINT_CODES.expressionInvalid]);
  });

  it('refuses_fields_that_hide_each_other_and_so_does_the_publish_lint', () => {
    expect(issuesOf(visibilityCycle()).map((found) => found.code)).toEqual([
      LINT_CODES.computedCycle,
    ]);
    expect(lintDefinition(visibilityCycle(), OPTIONS).issues.map((found) => found.code)).toEqual([
      LINT_CODES.computedCycle,
    ]);
  });

  it('applies_the_given_form_limits', () => {
    const limits = parseFormLimits({ maxFields: 1 });
    expect(() => compileForm(validJson(), { limits })).toThrow(FormDefinitionError);
  });
});

describe('createFormCompiler', () => {
  it('compiles_one_version_once', () => {
    const compiler = createFormCompiler();
    const first = compiler.compile('version-1', validJson());
    expect(compiler.compile('version-1', validJson())).toBe(first);
  });

  it('holds_at_most_maxCached_forms_and_drops_the_least_recently_used', () => {
    const compiler = createFormCompiler({ maxCached: 2 });
    const one = compiler.compile('1', validJson());
    const two = compiler.compile('2', validJson());
    compiler.compile('1', validJson());
    compiler.compile('3', validJson());
    expect(compiler.compile('1', validJson())).toBe(one);
    expect(compiler.compile('2', validJson())).not.toBe(two);
  });

  it('does_not_cache_a_failure', () => {
    const compiler = createFormCompiler();
    expect(() => compiler.compile('v', {})).toThrow(FormDefinitionError);
    expect(compiler.compile('v', validJson()).definition.key).toBe('quality.wir.rebar');
  });
});
