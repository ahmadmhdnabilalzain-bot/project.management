import i18next, { type i18n } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { ensureLanguage, type LoadArabic } from './language-loader';
import {
  persistLanguage,
  resolveInitialLanguage,
  type PreferenceStorage,
} from './language-preference';
import { loadProblemSentences, wordsForMissing, type LoadSentences } from './problem-sentences';
import { DEFAULT_LANGUAGE, directionOf, NAMESPACES, resources, type Language } from './resources';

export interface I18nEnvironment {
  readonly storage: PreferenceStorage;
  readonly browserLanguages: readonly string[];
  readonly root: HTMLElement;
  /** Replaced by tests only. */
  readonly loadArabic?: LoadArabic;
  /** Replaced by tests only. */
  readonly loadSentences?: LoadSentences;
}

/** Mirrors the active language onto `<html lang dir>` so CSS logical properties and screen readers follow it. */
export function applyDocumentLanguage(root: HTMLElement, language: Language): void {
  root.lang = language;
  root.dir = directionOf(language);
}

/**
 * Creates an i18next instance bound to a document. A fresh instance per call keeps
 * tests isolated; the app creates exactly one at startup.
 */
export async function createI18n(environment: I18nEnvironment): Promise<i18n> {
  const instance = i18next.createInstance();
  const wanted = resolveInitialLanguage(environment.storage, environment.browserLanguages);
  await instance.use(initReactI18next).init({
    // i18next keeps this object as its store and mutates it when a feature adds a namespace, so each instance gets its own copy.
    resources: structuredClone(resources),
    lng: DEFAULT_LANGUAGE,
    fallbackLng: DEFAULT_LANGUAGE,
    supportedLngs: ['en', 'ar'],
    ns: [...NAMESPACES],
    defaultNS: 'common',
    interpolation: { escapeValue: false }, // React escapes output.
    returnNull: false,
    parseMissingKeyHandler: (key) => wordsForMissing(instance, key),
    // `loaded`: the sentences for refusals arrived after the first screen was drawn.
    react: { bindI18n: 'languageChanged loaded' },
  });
  // Not awaited: the first screen does not wait for them.
  void loadProblemSentences(instance, environment.loadSentences);
  // Before anything is drawn. Without the strings the visit is in English; the choice stays stored.
  const arrived = await ensureLanguage(instance, wanted, environment.loadArabic);
  const initial = arrived ? wanted : DEFAULT_LANGUAGE;
  await instance.changeLanguage(initial);
  applyDocumentLanguage(environment.root, initial);
  instance.on('languageChanged', (next) => {
    const language = next === 'ar' ? 'ar' : 'en';
    applyDocumentLanguage(environment.root, language);
    persistLanguage(environment.storage, language);
  });
  return instance;
}
