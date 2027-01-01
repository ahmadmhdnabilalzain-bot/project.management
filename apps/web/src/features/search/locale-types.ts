import type en from '../../locales/en/search.json';

declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly search: typeof en;
  }
}
