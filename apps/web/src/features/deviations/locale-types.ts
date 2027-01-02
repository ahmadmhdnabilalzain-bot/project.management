import type en from '../../locales/en/deviations.json';

/** Types the `deviations` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly deviations: typeof en;
  }
}
