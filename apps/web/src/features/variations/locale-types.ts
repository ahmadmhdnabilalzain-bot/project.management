import type en from '../../locales/en/variations.json';

/** Types the `variations` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly variations: typeof en;
  }
}
