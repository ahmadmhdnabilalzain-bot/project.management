import type en from '../../locales/en/securities.json';

/** Types the `securities` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly securities: typeof en;
  }
}
