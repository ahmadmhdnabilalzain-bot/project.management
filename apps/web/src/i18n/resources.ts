import arAuth from '../locales/ar/auth.json';
import arCommon from '../locales/ar/common.json';
import arShell from '../locales/ar/shell.json';
import arUi from '../locales/ar/ui.json';
import enAuth from '../locales/en/auth.json';
import enCommon from '../locales/en/common.json';
import type enDashboard from '../locales/en/dashboard.json';
import enShell from '../locales/en/shell.json';
import type enProjects from '../locales/en/projects.json';
import type enStatus from '../locales/en/status.json';
import enUi from '../locales/en/ui.json';

export const SUPPORTED_LANGUAGES = ['en', 'ar'] as const;
export type Language = (typeof SUPPORTED_LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = 'en';

/**
 * Namespaces every screen needs, bundled into the initial JavaScript: keep them small. A
 * feature's own strings are NOT listed here; they load with the feature's lazy route (see
 * `lazy-namespace.tsx`) so the initial bundle does not grow with every module.
 * English is the source of truth for key types.
 */
export const resources = {
  en: { auth: enAuth, common: enCommon, shell: enShell, ui: enUi },
  ar: { auth: arAuth, common: arCommon, shell: arShell, ui: arUi },
} as const;

export const NAMESPACES = ['common', 'shell', 'auth', 'ui'] as const;

/**
 * Types of the feature namespaces that load lazily. Type-only imports: the JSON itself is
 * imported by the feature's route file. Add a line here when a feature adds a namespace.
 */
export interface LazyNamespaces {
  readonly dashboard: typeof enDashboard;
  readonly projects: typeof enProjects;
  readonly status: typeof enStatus;
}

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

/** Writing direction for a language; drives `<html dir>`. */
export function directionOf(language: Language): 'ltr' | 'rtl' {
  return language === 'ar' ? 'rtl' : 'ltr';
}
