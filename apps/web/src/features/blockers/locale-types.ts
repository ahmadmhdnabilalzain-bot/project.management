import type en from '../../locales/en/blockers.json';

declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly blockers: typeof en;
  }
}
