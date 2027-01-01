import type en from '../../locales/en/hints.json';

/** Types the `hints` namespace for `t()`. Loaded lazily with its screens. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly hints: typeof en;
  }
}
