import { join } from 'node:path';
import { z } from 'zod';
import type { ClientConfigIssue } from './errors.js';
import { isDirectory, listNames, readJson } from './files.js';
import { BIDI_CONTROLS, BIDI_PROBLEM } from './text.js';

export const LABEL_LANGUAGES = ['en', 'ar'] as const;
export type LabelLanguage = (typeof LABEL_LANGUAGES)[number];

export interface LabelTree {
  readonly [key: string]: string | LabelTree;
}
/** `{ en: { <namespace>: tree }, ar: { ... } }`, for the master's texts and a client's overrides. */
export type Labels = Readonly<Record<LabelLanguage, Readonly<Record<string, LabelTree>>>>;

const treeSchema: z.ZodType<LabelTree> = z.lazy(() =>
  z.record(z.string(), z.union([z.string(), treeSchema])),
);

const PLURAL_FORM = /_(zero|one|two|few|many|other)$/;
const PLACEHOLDER = /\{\{[^}]*\}\}/g;
const MARKUP = /<[/!a-zA-Z]/;

function flatten(tree: LabelTree, prefix = '', out = new Map<string, string>()) {
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix === '' ? key : `${prefix}.${key}`;
    if (typeof value === 'string') out.set(path, value);
    else flatten(value, path, out);
  }
  return out;
}

const placeholders = (value: string): string =>
  [...value.matchAll(PLACEHOLDER)]
    .map(([match]) => match.replaceAll(' ', ''))
    .sort()
    .join(' ');

/** The key without its plural suffix, when the master really has plural forms of it. */
function baseKey(master: ReadonlyMap<string, string>, key: string): string {
  const base = key.replace(PLURAL_FORM, '');
  return base !== key && master.has(`${base}_other`) ? base : key;
}

/** Every master key that says the same thing as `base`: itself, or all its plural forms. */
const formsOf = (master: ReadonlyMap<string, string>, base: string): string[] =>
  [...master.keys()].filter((key) => baseKey(master, key) === base);

function textProblem(master: string, override: string): string | undefined {
  if (override.trim() === '') return 'must not be empty';
  if (MARKUP.test(override)) return 'must be plain text, with no HTML';
  if (BIDI_CONTROLS.test(override)) return BIDI_PROBLEM;
  if (override.includes('$t(')) return 'must not refer to another label with $t()';
  const expected = placeholders(master);
  if (placeholders(override) !== expected) {
    return `must use exactly the placeholders of the built-in text: ${expected || 'none'}`;
  }
  return undefined;
}

/** A key with a dot looks like a path but changes nothing: the product's files are nested. */
function dottedKeys(file: string, tree: LabelTree, issues: ClientConfigIssue[], path = ''): void {
  for (const [key, value] of Object.entries(tree)) {
    const at = path === '' ? key : `${path}.${key}`;
    if (key.includes('.')) {
      const nested = key.split('.').reduceRight((inner, part) => `{"${part}": ${inner}}`, '"…"');
      issues.push({ file, key: at, problem: `write it nested instead: ${nested}` });
    } else if (typeof value !== 'string') {
      dottedKeys(file, value, issues, at);
    }
  }
}

function readNamespaces(dir: string, language: LabelLanguage, issues: ClientConfigIssue[]) {
  const found: Record<string, LabelTree> = {};
  for (const name of listNames(join(dir, 'labels', language))) {
    const file = `labels/${language}/${name}`;
    if (!name.endsWith('.json')) {
      issues.push({ file, problem: 'only <namespace>.json files belong here' });
      continue;
    }
    const tree = readJson(dir, file, treeSchema, issues);
    if (tree === undefined) continue;
    dottedKeys(file, tree, issues);
    found[name.slice(0, -'.json'.length)] = tree;
  }
  return found;
}

interface Texts {
  readonly builtIn: ReadonlyMap<string, string>;
  readonly own: ReadonlyMap<string, string>;
}

const labelsFile = (language: LabelLanguage, namespace: string): string =>
  `labels/${language}/${namespace}.json`;

/** Checks each override of one language, and returns the labels (base keys) it touches. */
function checkOverrides(file: string, { builtIn, own }: Texts, issues: ClientConfigIssue[]) {
  const touched: string[] = [];
  if (builtIn.size === 0 && own.size > 0) {
    issues.push({ file, problem: 'the product has no labels file of this name' });
    return touched;
  }
  for (const [key, value] of own) {
    const original = builtIn.get(key);
    const problem =
      original === undefined
        ? 'the product has no label with this key'
        : textProblem(original, value);
    if (problem !== undefined) issues.push({ file, key, problem });
    if (original !== undefined) touched.push(baseKey(builtIn, key));
  }
  return touched;
}

/** Each touched label must be overridden in both languages, in every plural form. */
function checkTwins(
  namespace: string,
  texts: Record<LabelLanguage, Texts>,
  touched: ReadonlySet<string>,
  issues: ClientConfigIssue[],
) {
  const missing = [...touched].sort().flatMap((base) =>
    LABEL_LANGUAGES.flatMap((language) => {
      const { builtIn, own } = texts[language];
      return formsOf(builtIn, base)
        .filter((key) => !own.has(key))
        .map((key) => ({ file: labelsFile(language, namespace), key }));
    }),
  );
  for (const at of missing) {
    issues.push({
      ...at,
      problem: 'is missing: override this label in both languages, in every plural form',
    });
  }
}

function checkNamespace(
  namespace: string,
  master: Labels,
  overrides: Labels,
  issues: ClientConfigIssue[],
) {
  const textsOf = (language: LabelLanguage): Texts => ({
    builtIn: flatten(master[language][namespace] ?? {}),
    own: flatten(overrides[language][namespace] ?? {}),
  });
  const texts = { en: textsOf('en'), ar: textsOf('ar') };
  const touched = new Set(
    LABEL_LANGUAGES.flatMap((language) =>
      checkOverrides(labelsFile(language, namespace), texts[language], issues),
    ),
  );
  checkTwins(namespace, texts, touched, issues);
}

/**
 * The client's label overrides, checked against the master's texts. An override changes words,
 * never structure: the key must exist, the placeholders must match, and both languages must
 * override the same label, in every plural form, so no screen is half translated.
 */
export function readLabels(dir: string, master: Labels, issues: ClientConfigIssue[]): Labels {
  const root = join(dir, 'labels');
  for (const name of listNames(root)) {
    if (!(LABEL_LANGUAGES as readonly string[]).includes(name) || !isDirectory(join(root, name))) {
      issues.push({
        file: `labels/${name}`,
        problem: 'only the folders "en" and "ar" belong here',
      });
    }
  }
  const overrides: Labels = {
    en: readNamespaces(dir, 'en', issues),
    ar: readNamespaces(dir, 'ar', issues),
  };
  const namespaces = new Set([...Object.keys(overrides.en), ...Object.keys(overrides.ar)]);
  for (const namespace of [...namespaces].sort()) {
    checkNamespace(namespace, master, overrides, issues);
  }
  return overrides;
}

/** `master` with the overrides laid over it. Keys the client did not touch stay as they are. */
export function mergeLabels(master: LabelTree, own: LabelTree): LabelTree {
  const merged: Record<string, string | LabelTree> = { ...master };
  for (const [key, value] of Object.entries(own)) {
    const current = merged[key];
    merged[key] =
      typeof value === 'object' && typeof current === 'object'
        ? mergeLabels(current, value)
        : value;
  }
  return merged;
}
