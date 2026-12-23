import type en from '../../locales/en/site.json';

declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly site: typeof en;
  }
}
