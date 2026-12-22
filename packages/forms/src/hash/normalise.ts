import { DEFAULT_MAX_ATTACHMENTS } from '../answers/leaf-options.js';
import { DEFAULT_TEXT_LENGTH } from '../answers/leaf-values.js';
import type { CompiledForm } from '../compile/compile.js';
import type { FormField, FormSection } from '../dsl/definition.js';
import { childrenOf } from '../expr/parser.js';
import type { Node } from '../expr/ast.js';
import { expressionKey } from '../lint/rule-expressions.js';

type Plain = Record<string, unknown>;

/** A value equal to its default says nothing, so it is left out (design §2.4, §2.4.2). */
const DEFAULTS: Readonly<Record<string, Plain>> = {
  answered: { required: false, searchable: false, sensitivity: 'S1', fact: false },
  text: { reportable: false, multiline: false, maxLength: DEFAULT_TEXT_LENGTH, format: 'plain' },
  number: { reportable: true },
  date: { reportable: true, notFuture: false },
  datetime: { reportable: true, notFuture: false },
  choice: { reportable: true, multiple: false, minSelected: 0 },
  check: {
    reportable: true,
    allowNa: false,
    naRequiresReason: false,
    passValue: 'yes',
    note: 'off',
  },
  attachment: {
    reportable: true,
    accept: 'any',
    min: 0,
    max: DEFAULT_MAX_ATTACHMENTS,
    requireGeotag: false,
  },
  signature: { reportable: true },
  location: { reportable: true, allowPin: false, primaryLocation: false },
  computed: { reportable: true },
  info: {},
};

const without = (source: Plain, defaults: Plain): Plain =>
  Object.fromEntries(
    Object.entries(source).filter(([key, value]) => value !== undefined && defaults[key] !== value),
  );

const asSet = (items: readonly string[]): string[] => [...new Set(items)].sort();

/** `040.00` and `40` are one bound. A loop, because a regex for trailing zeros backtracks. */
function decimal(value: string): string {
  const [whole = '', fraction = ''] = value.replace(/^(-?)0+(?=\d)/, '$1').split('.');
  let end = fraction.length;
  while (fraction[end - 1] === '0') end -= 1;
  const text = end === 0 ? whole : `${whole}.${fraction.slice(0, end)}`;
  return text === '-0' ? '0' : text;
}

/** The syntax tree without positions: spacing, brackets and `and`/`&&` do not change it. */
function meaning(node: Node): unknown {
  switch (node.kind) {
    case 'num':
    case 'str':
    case 'bool':
      return [node.kind, node.value];
    case 'ref':
      return ['ref', node.key];
    default: {
      const name = node.kind === 'call' ? node.name : node.kind === 'list' ? '' : node.op;
      return [node.kind, name, ...childrenOf(node).map(meaning)];
    }
  }
}

function expression(compiled: CompiledForm, path: readonly (string | number)[]): unknown {
  const parsed = compiled.expressions.get(expressionKey(path));
  return parsed === undefined ? undefined : meaning(parsed.root);
}

function normaliseField(
  compiled: CompiledForm,
  field: FormField,
  path: readonly (string | number)[],
): Plain {
  const out: Plain = { ...field };
  for (const name of ['visibleWhen', 'requiredWhen', 'expr']) {
    if (name in out) out[name] = expression(compiled, [...path, name]);
  }
  if (field.type === 'number') {
    if (field.min !== undefined) out['min'] = decimal(field.min);
    if (field.max !== undefined) out['max'] = decimal(field.max);
  }
  if (field.type === 'check' && (field.photos?.max ?? 0) === 0) delete out['photos'];
  if (field.type === 'signature') out['methods'] = asSet(field.methods);
  if (field.type === 'choice') {
    out['options'] = field.options.map((option) => without({ ...option }, { retired: false }));
  }
  const shared = field.type === 'info' ? {} : DEFAULTS['answered'];
  return without(out, { ...shared, ...DEFAULTS[field.type] });
}

function normaliseSection(compiled: CompiledForm, section: FormSection, index: number): Plain {
  const path = ['sections', index];
  const rules = section.rules?.map((rule, ruleIndex) => ({
    expr: expression(compiled, [...path, 'rules', ruleIndex, 'expr']),
    message: rule.message,
  }));
  return without(
    {
      ...section,
      visibleWhen: expression(compiled, [...path, 'visibleWhen']),
      rules: rules === undefined || rules.length === 0 ? undefined : rules,
      fields: section.fields.map((field, fieldIndex) =>
        normaliseField(compiled, field, [...path, 'fields', fieldIndex]),
      ),
    },
    {},
  );
}

/** One document for one meaning: what `contentHash` signs. */
export function normaliseDefinition(compiled: CompiledForm): Plain {
  const { definition } = compiled;
  const { bind, audience, facts } = definition;
  return without(
    {
      ...definition,
      bind: bind.mode === 'embedded' ? { ...bind, slots: asSet(bind.slots) } : bind,
      audience: { parties: asSet(audience.parties) },
      facts: facts === undefined || facts.length === 0 ? undefined : asSet(facts),
      sections: definition.sections.map((section, index) =>
        normaliseSection(compiled, section, index),
      ),
    },
    { critical: false, commercialScope: 'none' },
  );
}
