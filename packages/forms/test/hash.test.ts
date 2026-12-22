import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compileForm, contentHash, hashDocument, type HashPorts } from '../src/index.js';
import { field, formWith, section, validJson, type JsonObject } from './support.js';

/** RFC 8785 for the values used here. The API passes the platform canonicaliser (design §3.3). */
function canonicalise(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalise).join(',')}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value);
  const members = Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, member]) => `${JSON.stringify(key)}:${canonicalise(member)}`);
  return `{${members.join(',')}}`;
}

const PORTS: HashPorts = {
  canonicalise,
  sha256Hex: (bytes) => createHash('sha256').update(bytes).digest('hex'),
};

const hashOf = (input: unknown): string => contentHash(compileForm(input), PORTS);

/** The property tests below compile hundreds of forms: under 1 s alone, several on a busy CI runner. */
const PROPERTY_TIMEOUT_MS = 30_000;

/** The same document with the members of every object in a shuffled order. */
function shuffled(value: unknown, ranks: readonly number[]): unknown {
  if (Array.isArray(value)) return value.map((item) => shuffled(item, ranks));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .map(([key, member], index) => [ranks[index % ranks.length] ?? 0, key, member] as const)
      .sort(([a], [b]) => a - b)
      .map(([, key, member]) => [key, shuffled(member, ranks)]),
  );
}

interface Canonicalisation {
  readonly input: unknown;
  readonly canonical: string;
}

describe('the canonical form (RFC 8785, ADR-0013 D3)', () => {
  it('is_what_the_shared_vector_says', () => {
    const { canonicalisation } = JSON.parse(
      readFileSync(new URL('../vectors/forms.json', import.meta.url), 'utf8'),
    ) as { canonicalisation: Canonicalisation };
    expect(canonicalise(canonicalisation.input)).toBe(canonicalisation.canonical);
  });
});

describe('contentHash', () => {
  it('is_sha256_over_the_canonical_document', () => {
    expect(hashDocument({ b: 1, a: 'x' }, PORTS)).toBe(
      `sha256:${createHash('sha256').update('{"a":"x","b":1}').digest('hex')}`,
    );
    expect(hashOf(validJson())).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('does_not_depend_on_member_order', { timeout: PROPERTY_TIMEOUT_MS }, () => {
    const expected = hashOf(validJson());
    fc.assert(
      fc.property(fc.array(fc.integer(), { minLength: 1, maxLength: 12 }), (ranks) => {
        return hashOf(shuffled(validJson(), ranks)) === expected;
      }),
      { seed: 20261222, numRuns: 200 },
    );
  });

  const plain = (): JsonObject =>
    formWith(
      section('main', [
        field('kind', 'text'),
        field('size', 'number', { min: '6', max: '40' }),
        field('ok', 'check', { visibleWhen: "kind == 'a' and size > 1" }),
      ]),
    );

  const sameMeaning: readonly (readonly [string, (form: JsonObject) => void])[] = [
    [
      'written-out form defaults',
      (f) => Object.assign(f, { critical: false, facts: [], commercialScope: 'none' }),
    ],
    [
      'written-out field defaults',
      (f) =>
        Object.assign(at(f, 0), {
          required: false,
          multiline: false,
          maxLength: 500,
          format: 'plain',
          sensitivity: 'S1',
          reportable: false,
          searchable: false,
          fact: false,
        }),
    ],
    [
      'written-out check defaults',
      (f) =>
        Object.assign(at(f, 2), {
          allowNa: false,
          naRequiresReason: false,
          passValue: 'yes',
          note: 'off',
          photos: { max: 0 },
          reportable: true,
        }),
    ],
    ['another spelling of a bound', (f) => Object.assign(at(f, 1), { min: '6.000', max: '040' })],
    [
      'other spacing, parentheses and word operators',
      (f) => Object.assign(at(f, 2), { visibleWhen: "(kind=='a')&&(size>1.0)" }),
    ],
    [
      'another order of a set',
      (f) => Object.assign(f, { audience: { parties: ['contractor', 'contractor'] } }),
    ],
  ];

  const at = (form: JsonObject, index: number): JsonObject => {
    const [main] = form.sections as { fields: JsonObject[] }[];
    const found = main?.fields[index];
    if (found === undefined) throw new Error(`No field ${String(index)}`);
    return found;
  };

  it.each([
    ['6.50', '6.5'],
    ['-0.0', '0'],
    ['10.000', '10'],
    ['-007.0100', '-7.01'],
  ])('reads the bound %s as %s', (written, plainly) => {
    const bounded = (min: string) =>
      formWith(section('main', [field('size', 'number', { min, max: '40' })]));
    expect(hashOf(bounded(written))).toBe(hashOf(bounded(plainly)));
    expect(hashOf(bounded(written))).not.toBe(hashOf(bounded('1')));
  });

  it.each(sameMeaning)('is the same for %s', (_name, change) => {
    const changed = plain();
    change(changed);
    expect(hashOf(changed)).toBe(hashOf(plain()));
  });

  it.each([
    ['a label', (f: JsonObject) => Object.assign(at(f, 0), { label: { en: 'Other', ar: 'نص' } })],
    ['a bound', (f: JsonObject) => Object.assign(at(f, 1), { max: '41' })],
    [
      'a condition',
      (f: JsonObject) => Object.assign(at(f, 2), { visibleWhen: "kind == 'a' or size > 1" }),
    ],
    [
      'the field order',
      (f: JsonObject) => ((f.sections as JsonObject[])[0]?.fields as unknown[]).reverse(),
    ],
    ['required', (f: JsonObject) => Object.assign(at(f, 0), { required: true })],
  ])('changes with %s', (_name, change) => {
    const changed = plain();
    change(changed);
    expect(hashOf(changed)).not.toBe(hashOf(plain()));
  });

  it('changes_with_any_label_text', { timeout: PROPERTY_TIMEOUT_MS }, () => {
    const original = hashOf(plain());
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z]{1,20}$/), (text) => {
        const changed = plain();
        changed.title = { en: text, ar: 'نص' };
        return (hashOf(changed) === original) === (text === 'Test');
      }),
      { seed: 20261222, numRuns: 200 },
    );
  });
});

describe('set order in the definition', () => {
  it('does_not_change_the_hash_of_embedded_slots', () => {
    const embedded = (slots: string[]) => ({
      ...formWith(section('main', [field('a', 'text')])),
      bind: { mode: 'embedded', host: 'wir', slots },
    });
    expect(hashOf(embedded(['before', 'after']))).toBe(hashOf(embedded(['after', 'before'])));
  });
});
