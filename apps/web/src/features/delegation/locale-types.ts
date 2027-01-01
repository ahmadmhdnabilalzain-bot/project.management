import type en from '../../locales/en/delegation.json';

/** Types the `delegation` namespace for `t()`. Loaded lazily with its route. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly delegation: typeof en;
  }
}
