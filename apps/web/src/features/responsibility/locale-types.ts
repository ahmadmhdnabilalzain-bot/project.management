import type en from '../../locales/en/responsibility.json';

/** Types the `responsibility` namespace for `t()`. Loaded lazily with its route. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly responsibility: typeof en;
  }
}
