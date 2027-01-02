import type en from '../../../locales/en/stamps.json';

/** Types the `stamps` namespace for `t()`. Loaded lazily with its route. */
declare module '../../../i18n/resources' {
  interface LazyNamespaces {
    readonly stamps: typeof en;
  }
}
