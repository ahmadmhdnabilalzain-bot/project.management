import type en from '../../locales/en/company-papers.json';

/** Types the `company-papers` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly 'company-papers': typeof en;
  }
}
