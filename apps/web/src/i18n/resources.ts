import arAuth from '../locales/ar/auth.json';
import arCommon from '../locales/ar/common.json';
import arDashboard from '../locales/ar/dashboard.json';
import arShell from '../locales/ar/shell.json';
import arStatus from '../locales/ar/status.json';
import enAuth from '../locales/en/auth.json';
import enCommon from '../locales/en/common.json';
import enDashboard from '../locales/en/dashboard.json';
import enShell from '../locales/en/shell.json';
import enStatus from '../locales/en/status.json';

export const SUPPORTED_LANGUAGES = ['en', 'ar'] as const;
export type Language = (typeof SUPPORTED_LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = 'en';

/** One namespace per feature. English is the source of truth for key types. */
export const resources = {
  en: { auth: enAuth, common: enCommon, dashboard: enDashboard, shell: enShell, status: enStatus },
  ar: { auth: arAuth, common: arCommon, dashboard: arDashboard, shell: arShell, status: arStatus },
} as const;

export const NAMESPACES = ['common', 'shell', 'dashboard', 'status', 'auth'] as const;

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

/** Writing direction for a language; drives `<html dir>`. */
export function directionOf(language: Language): 'ltr' | 'rtl' {
  return language === 'ar' ? 'rtl' : 'ltr';
}
