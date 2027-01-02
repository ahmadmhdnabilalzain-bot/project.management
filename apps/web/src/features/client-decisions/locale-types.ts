import type en from '../../locales/en/decisions.json';

/** Types the `decisions` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly decisions: typeof en;
  }
}
