import type en from '../../locales/en/contracts.json';

/** Types the `contracts` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly contracts: typeof en;
  }
}
