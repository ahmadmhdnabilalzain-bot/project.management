import type en from '../../locales/en/subcontracts.json';

/** Types the `subcontracts` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly subcontracts: typeof en;
  }
}
