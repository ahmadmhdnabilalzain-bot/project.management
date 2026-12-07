import type { z } from 'zod';
import type { EventContract } from './contract.js';

/**
 * The payload rules of ADR-0013 D6, as a function so the contract test (and the
 * in-memory harness) can run them against any contract, including a deliberately
 * bad one. Returns one violation per broken rule; an empty list means the contract is fine.
 */
export interface ContractViolation {
  readonly contract: string;
  /** Dot path to the field, empty for a rule about the whole contract. */
  readonly path: string;
  readonly rule:
    | 'payload-not-strict'
    | 'missing-sensitivity'
    | 'sensitivity-too-high'
    | 'unbounded-string'
    | 'unconstrained-type'
    | 'denied-field-name'
    | 'money-field'
    | 'envelope-field'
    | 'encrypted-field'
    | 'event-type-names-s3-fact';
  readonly detail: string;
}

/** Field names that identify personal data (threat model T-29 redaction list). */
const DENIED_WORDS: ReadonlySet<string> = new Set([
  'passport',
  'iban',
  'wage',
  'salary',
  'dob',
  'phone',
  'mobile',
  'email',
  'name',
  'address',
]);
/** Names matched as substrings of the joined words, so `phoneNumber`, `mobileno` or `ibancode` cannot slip past the word list. */
const DENIED_JOINED = [
  'emiratesid',
  'labourcard',
  'phonenumber',
  'mobileno',
  'mobilenumber',
  'emailaddress',
  'passportno',
  'passportnumber',
  'ibancode',
  'ibannumber',
] as const;
const MONEY_WORDS: ReadonlySet<string> = new Set([
  'amount',
  'rate',
  'price',
  'value',
  'total',
  'net',
]);
/** Fields the envelope owns: a payload must never repeat them (D6 "no envelope duplicates"). */
const ENVELOPE_FIELDS: ReadonlySet<string> = new Set([
  'tenantid',
  'projectid',
  'eventid',
  'occurredat',
  'correlationid',
  'actor',
]);
const S3_WORDS = [
  'injury',
  'medical',
  'disease',
  'disability',
  'fatality',
  'disciplinary',
  'visa',
  'immigration',
  'wage',
] as const;
const ALLOWED_SENSITIVITY: ReadonlySet<string> = new Set(['S0', 'S1']);
const BOUNDED_STRING_FORMATS: ReadonlySet<string> = new Set([
  'uuid',
  'guid',
  'date',
  'datetime',
  'time',
]);

type SchemaLike = z.ZodType;
interface SchemaDef {
  readonly type: string;
  readonly innerType?: SchemaLike;
  readonly element?: SchemaLike;
  readonly options?: readonly SchemaLike[];
  readonly left?: SchemaLike;
  readonly right?: SchemaLike;
  readonly keyType?: SchemaLike;
  readonly valueType?: SchemaLike;
  readonly items?: readonly SchemaLike[];
  readonly rest?: SchemaLike | null;
  readonly in?: SchemaLike;
  readonly out?: SchemaLike;
  readonly getter?: () => SchemaLike;
  readonly shape?: Readonly<Record<string, SchemaLike>>;
  readonly catchall?: SchemaLike;
  readonly format?: string;
}

const defOf = (schema: SchemaLike): SchemaDef => schema.def;

/** Types that wrap exactly one inner schema and add no data of their own. */
const WRAPPER_TYPES: ReadonlySet<string> = new Set([
  'optional',
  'nullable',
  'default',
  'prefault',
  'nonoptional',
  'readonly',
  'catch',
]);
/** `custom` runs arbitrary code and `template_literal` builds an open-ended string: neither is a bounded shape. */
const UNCONSTRAINED_TYPES: ReadonlySet<string> = new Set([
  'any',
  'unknown',
  'custom',
  'template_literal',
]);

/** Splits `workerId`, `worker_id` and `worker-id` into lowercase words. */
function wordsOf(name: string): string[] {
  return name
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_-]+/)
    .filter((word) => word !== '')
    .map((word) => word.toLowerCase());
}

/** The sensitivity annotation, looked up on the field and then on each wrapped schema. */
function sensitivityOf(schema: SchemaLike): unknown {
  let current: SchemaLike | undefined = schema;
  while (current !== undefined) {
    const meta = current.meta() as Record<string, unknown> | undefined;
    if (meta?.['sensitivity'] !== undefined) {
      return meta['sensitivity'];
    }
    const def = defOf(current);
    current = WRAPPER_TYPES.has(def.type) ? def.innerType : undefined;
  }
  return undefined;
}

function isBoundedString(schema: SchemaLike): boolean {
  const string = schema as z.ZodString;
  if (string.maxLength !== null) {
    return true;
  }
  const format = defOf(schema).format;
  return format !== undefined && BOUNDED_STRING_FORMATS.has(format);
}

function namingViolations(name: string): { rule: ContractViolation['rule']; detail: string }[] {
  const words = wordsOf(name);
  const joined = words.join('');
  const found: { rule: ContractViolation['rule']; detail: string }[] = [];
  if (ENVELOPE_FIELDS.has(joined)) {
    found.push({ rule: 'envelope-field', detail: 'the envelope already carries this field' });
  }
  if (
    words.some((word) => DENIED_WORDS.has(word)) ||
    DENIED_JOINED.some((denied) => joined.includes(denied))
  ) {
    found.push({ rule: 'denied-field-name', detail: 'the name is on the personal-data deny-list' });
  }
  if (/(_enc|Enc)$/.test(name)) {
    found.push({ rule: 'encrypted-field', detail: 'encrypted columns never travel in events' });
  }
  if (name.endsWith('_minor') || words.some((word) => MONEY_WORDS.has(word))) {
    found.push({ rule: 'money-field', detail: 'money is S2 and is fetched, never carried' });
  }
  return found;
}

function isPersonPointing(name: string): boolean {
  return (
    name === 'worker_ref' ||
    name === 'user_id' ||
    name.endsWith('_worker_id') ||
    name.startsWith('person_')
  );
}

/** What the walker collects while it descends through every schema node. */
interface WalkState {
  readonly contract: string;
  readonly violations: ContractViolation[];
  readonly fieldNames: string[];
  readonly seen: Set<SchemaLike>;
}

function report(
  state: WalkState,
  path: string,
  rule: ContractViolation['rule'],
  detail: string,
): void {
  state.violations.push({ contract: state.contract, path, rule, detail });
}

/** The child schemas of a node, with the path segment each adds. */
function childrenOf(def: SchemaDef): { schema: SchemaLike; segment: string }[] {
  const children: { schema: SchemaLike; segment: string }[] = [];
  const add = (schema: SchemaLike | null | undefined, segment: string): void => {
    if (schema !== undefined && schema !== null) {
      children.push({ schema, segment });
    }
  };
  if (WRAPPER_TYPES.has(def.type)) {
    add(def.innerType, '');
  }
  add(def.element, '[]');
  (def.options ?? []).forEach((option, index) => {
    add(option, `|${String(index)}`);
  });
  add(def.left, '&0');
  add(def.right, '&1');
  add(def.keyType, '{key}');
  add(def.valueType, '{value}');
  (def.items ?? []).forEach((item, index) => {
    add(item, `[${String(index)}]`);
  });
  add(def.rest, '[...]');
  add(def.in, '|in');
  add(def.out, '|out');
  if (def.type === 'lazy' && def.getter !== undefined) {
    add(def.getter(), '(lazy)');
  }
  return children;
}

function checkObjectFields(def: SchemaDef, path: string, state: WalkState): void {
  if (def.catchall === undefined || defOf(def.catchall).type !== 'never') {
    report(
      state,
      path,
      'payload-not-strict',
      'an object must reject unknown fields (z.strictObject)',
    );
  }
  for (const [name, field] of Object.entries(def.shape ?? {})) {
    const fieldPath = path === '' ? name : `${path}.${name}`;
    state.fieldNames.push(name);
    const sensitivity = sensitivityOf(field);
    if (sensitivity === undefined) {
      report(
        state,
        fieldPath,
        'missing-sensitivity',
        'annotate the field with .meta({ sensitivity: "S0" | "S1" })',
      );
    } else if (typeof sensitivity !== 'string' || !ALLOWED_SENSITIVITY.has(sensitivity)) {
      report(
        state,
        fieldPath,
        'sensitivity-too-high',
        'only S0 and S1 data may travel in an event',
      );
    }
    for (const found of namingViolations(name)) {
      report(state, fieldPath, found.rule, found.detail);
    }
    walk(field, fieldPath, state);
  }
}

/**
 * Visits a schema and every schema reachable from it: wrappers, arrays, unions
 * (including discriminated ones), intersections, records, tuples, lazy and piped
 * schemas. The string and type rules apply at every depth, so a free-text string
 * cannot hide inside an array, a union member or a record value.
 */
function walk(schema: SchemaLike, path: string, state: WalkState): void {
  if (state.seen.has(schema)) {
    return;
  }
  state.seen.add(schema);
  const def = defOf(schema);
  if (UNCONSTRAINED_TYPES.has(def.type)) {
    report(
      state,
      path,
      'unconstrained-type',
      `z.${def.type}() accepts anything: spell the shape out`,
    );
  } else if (def.type === 'string' && !isBoundedString(schema)) {
    report(
      state,
      path,
      'unbounded-string',
      'a string needs .max(N), a format or an enum: free text is not allowed',
    );
  } else if (def.type === 'object') {
    checkObjectFields(def, path, state);
  }
  for (const child of childrenOf(def)) {
    walk(child.schema, `${path}${child.segment}`, state);
  }
}

export function findContractViolations(contract: EventContract): ContractViolation[] {
  const state: WalkState = {
    contract: contract.type,
    violations: [],
    fieldNames: [],
    seen: new Set(),
  };
  walk(contract.payload, '', state);
  if (state.fieldNames.some((name) => isPersonPointing(name))) {
    const typeWords = wordsOf(contract.type.replaceAll('.', '_'));
    for (const word of S3_WORDS.filter((candidate) => typeWords.includes(candidate))) {
      report(
        state,
        '',
        'event-type-names-s3-fact',
        `the type names an S3 fact ("${word}") while the payload points at a person`,
      );
    }
  }
  return state.violations;
}
