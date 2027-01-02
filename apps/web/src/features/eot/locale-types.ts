import type en from '../../locales/en/eot.json';

/** Types the `eot` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly eot: typeof en;
  }
}
