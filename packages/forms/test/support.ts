import { readFileSync } from 'node:fs';
import type { LintCatalogue, LintOptions } from '../src/index.js';

/** Untyped JSON a test may break on purpose. Known properties are listed so dot access is allowed. */
export interface JsonObject {
  [property: string]: unknown;
  schema?: unknown;
  key?: unknown;
  title?: unknown;
  kind?: unknown;
  commercialScope?: unknown;
  bind?: unknown;
  audience?: unknown;
  facts?: unknown;
  sections?: unknown;
  fields?: unknown;
  type?: unknown;
  label?: unknown;
  help?: unknown;
  required?: unknown;
  requiredWhen?: unknown;
  visibleWhen?: unknown;
  unit?: unknown;
  scale?: unknown;
  min?: unknown;
  max?: unknown;
  options?: unknown;
  repeat?: unknown;
  rules?: unknown;
  expr?: unknown;
  result?: unknown;
  methods?: unknown;
  signerPermission?: unknown;
  sensitivity?: unknown;
  fact?: unknown;
  primaryLocation?: unknown;
  accept?: unknown;
  requireGeotag?: unknown;
  rowLabelField?: unknown;
  maxLength?: unknown;
  multiple?: unknown;
  minSelected?: unknown;
  maxSelected?: unknown;
  colour?: unknown;
  self?: unknown;
}

/** Test-only: loads a JSON fixture. The package source itself uses no Node built-ins. */
export function loadFixture(name: string): unknown {
  return JSON.parse(
    readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'),
  ) as unknown;
}

/** A fresh deep copy of the golden valid definition, as untyped JSON a test may break. */
export function validJson(): JsonObject {
  return structuredClone(loadFixture('valid-wir-rebar.json')) as JsonObject;
}

export function sectionOf(definition: JsonObject, key: string): JsonObject {
  const found = (definition.sections as JsonObject[]).find((section) => section.key === key);
  if (found === undefined) throw new Error(`Fixture has no section ${key}`);
  return found;
}

export function fieldOf(definition: JsonObject, key: string): JsonObject {
  for (const section of definition.sections as JsonObject[]) {
    const found = (section.fields as JsonObject[]).find((field) => field.key === key);
    if (found !== undefined) return found;
  }
  throw new Error(`Fixture has no field ${key}`);
}

export const CATALOGUE: LintCatalogue = {
  units: new Set(['mm', 'm', 'kg', 'mpa', 'aed']),
  moneyUnits: new Set(['aed']),
  permissions: new Set(['wir:inspect', 'wir:create']),
  workflowTemplateKeys: new Set(['01.form_submission']),
  hostTypes: new Set(['wir', 'ptw']),
  partyTypes: new Set(['contractor', 'subcontractor', 'consultant', 'owner']),
};

export const OPTIONS: LintOptions = { catalogue: CATALOGUE, computedFieldsEnabled: true };

/** A minimal valid definition around the given sections, for tests about one behaviour. */
export function formWith(...sections: JsonObject[]): JsonObject {
  return {
    schema: 1,
    key: 'test.form',
    title: bilingual('Test'),
    kind: 'checklist',
    bind: { mode: 'standalone' },
    audience: { parties: ['contractor'] },
    sections,
  };
}

export function bilingual(text: string): { en: string; ar: string } {
  return { en: text, ar: 'نص' };
}

export function section(key: string, fields: JsonObject[], extra: JsonObject = {}): JsonObject {
  return { key, title: bilingual(key), fields, ...extra };
}

export function field(key: string, type: string, extra: JsonObject = {}): JsonObject {
  return { key, type, label: bilingual(key), ...extra };
}
