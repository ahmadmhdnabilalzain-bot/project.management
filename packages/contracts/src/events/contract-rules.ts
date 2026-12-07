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
  'dob',
  'phone',
  'email',
  'name',
  'address',
]);
const DENIED_JOINED = ['emiratesid', 'labourcard'] as const;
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
  readonly shape?: Readonly<Record<string, SchemaLike>>;
  readonly catchall?: SchemaLike;
  readonly format?: string;
}

const defOf = (schema: SchemaLike): SchemaDef => schema.def;

const WRAPPER_TYPES: ReadonlySet<string> = new Set(['optional', 'nullable', 'default', 'readonly']);

/** Splits `workerId`, `worker_id` and `worker-id` into lowercase words. */
function wordsOf(name: string): string[] {
  return name
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_-]+/)
    .filter((word) => word !== '')
    .map((word) => word.toLowerCase());
}

function unwrap(schema: SchemaLike): SchemaLike {
  let current = schema;
  for (;;) {
    const def = defOf(current);
    if (!WRAPPER_TYPES.has(def.type) || def.innerType === undefined) {
      return current;
    }
    current = def.innerType;
  }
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

function collectFields(
  schema: SchemaLike,
  prefix: string,
  out: { path: string; name: string; schema: SchemaLike }[],
): void {
  const base = unwrap(schema);
  const def = defOf(base);
  if (def.type === 'array' && def.element !== undefined) {
    collectFields(def.element, prefix, out);
    return;
  }
  if (def.type !== 'object' || def.shape === undefined) {
    return;
  }
  for (const [name, field] of Object.entries(def.shape)) {
    const path = prefix === '' ? name : `${prefix}.${name}`;
    out.push({ path, name, schema: field });
    collectFields(field, path, out);
  }
}

function fieldViolations(
  contract: string,
  field: { path: string; name: string; schema: SchemaLike },
): ContractViolation[] {
  const violations: ContractViolation[] = [];
  const add = (rule: ContractViolation['rule'], detail: string): void => {
    violations.push({ contract, path: field.path, rule, detail });
  };
  const sensitivity = sensitivityOf(field.schema);
  if (sensitivity === undefined) {
    add('missing-sensitivity', 'annotate the field with .meta({ sensitivity: "S0" | "S1" })');
  } else if (typeof sensitivity !== 'string' || !ALLOWED_SENSITIVITY.has(sensitivity)) {
    add('sensitivity-too-high', 'only S0 and S1 data may travel in an event');
  }
  if (defOf(unwrap(field.schema)).type === 'string' && !isBoundedString(unwrap(field.schema))) {
    add(
      'unbounded-string',
      'a string needs .max(N), a format or an enum: free text is not allowed',
    );
  }
  for (const found of namingViolations(field.name)) {
    add(found.rule, found.detail);
  }
  return violations;
}

export function findContractViolations(contract: EventContract): ContractViolation[] {
  const violations: ContractViolation[] = [];
  const payloadDef = defOf(contract.payload);
  if (payloadDef.catchall === undefined || defOf(payloadDef.catchall).type !== 'never') {
    violations.push({
      contract: contract.type,
      path: '',
      rule: 'payload-not-strict',
      detail: 'the producer schema must reject unknown fields (z.strictObject)',
    });
  }
  const fields: { path: string; name: string; schema: SchemaLike }[] = [];
  collectFields(contract.payload, '', fields);
  for (const field of fields) {
    violations.push(...fieldViolations(contract.type, field));
  }
  if (fields.some((field) => isPersonPointing(field.name))) {
    const typeWords = wordsOf(contract.type.replaceAll('.', '_'));
    const s3 = S3_WORDS.filter((word) => typeWords.includes(word));
    for (const word of s3) {
      violations.push({
        contract: contract.type,
        path: '',
        rule: 'event-type-names-s3-fact',
        detail: `the type names an S3 fact ("${word}") while the payload points at a person`,
      });
    }
  }
  return violations;
}
