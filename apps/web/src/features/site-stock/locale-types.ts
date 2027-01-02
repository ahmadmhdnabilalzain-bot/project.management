import type en from '../../locales/en/site-stock.json';

/** Types the `siteStock` namespace for `t()`. Loaded lazily with its route (see `i18n/resources.ts`). */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly siteStock: typeof en;
  }
}
