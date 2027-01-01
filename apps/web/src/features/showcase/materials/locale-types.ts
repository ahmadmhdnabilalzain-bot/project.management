import type materials from './locales/en.json';

/** The strings of the area, for typed translation keys. */
declare module '../../../i18n/resources' {
  interface LazyNamespaces {
    'showcase-materials': typeof materials;
  }
}
