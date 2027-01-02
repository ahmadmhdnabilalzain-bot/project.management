import type enAuth from '../locales/en/auth.json';
import type enCommon from '../locales/en/common.json';
import type enErrors from '../locales/en/errors.json';
import type enFailures from '../locales/en/failures.json';
import type enShell from '../locales/en/shell.json';
import type enUi from '../locales/en/ui.json';
import { groupByLanguage } from './locale-files';

export const SUPPORTED_LANGUAGES = ['en', 'ar'] as const;
export type Language = (typeof SUPPORTED_LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = 'en';

/**
 * The namespaces every screen needs, owned by the shell and bundled into the initial JavaScript
 * in English: keep them small. Arabic travels apart (`arabic.ts`), and so do the sentences for the
 * server's refusals, one per problem code (`errors.json`, see `problem-sentences.ts`): at first
 * `errors` holds only `failures.json`, what can be said without them. Only the shell edits `common.json`; a module puts its strings in its own
 * namespace file `locales/{en,ar}/<namespace>.json`, which loads with the module's lazy route
 * (see `lazy-namespace.tsx`) so the initial bundle does not grow with every module.
 * English is the source of truth for key types.
 */
// A type alias, not an interface: i18next needs the implicit index signature of an object type.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type ShellNamespaces = {
  readonly auth: typeof enAuth;
  readonly common: typeof enCommon;
  readonly errors: typeof enErrors & typeof enFailures;
  readonly shell: typeof enShell;
  readonly ui: typeof enUi;
};

// The glob pattern must be a literal for Vite, so it names the shell namespaces once.
const shellFiles = import.meta.glob('../locales/en/{auth,common,failures,shell,ui}.json', {
  eager: true,
  import: 'default',
});
const { failures, ...others } = groupByLanguage(shellFiles as Record<string, object>).en;

export const resources = { en: { ...others, errors: failures } as unknown as ShellNamespaces };

export const NAMESPACES = Object.keys(resources.en).sort() as readonly (keyof ShellNamespaces)[];

/**
 * Types of the feature namespaces that load lazily. A module adds its own entry from its own
 * file, by declaration merging, so nobody edits this file:
 *
 *     import type en from '../../locales/en/rfis.json';
 *     declare module '../../i18n/resources' {
 *       interface LazyNamespaces { readonly rfis: typeof en }
 *     }
 *
 * Type-only: the JSON itself is imported by the module's lazy route file.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- extended by declaration merging
export interface LazyNamespaces {}

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

/** Writing direction for a language; drives `<html dir>`. */
export function directionOf(language: Language): 'ltr' | 'rtl' {
  return language === 'ar' ? 'rtl' : 'ltr';
}
