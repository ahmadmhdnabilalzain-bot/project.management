import type en from '../../locales/en/deliveries.json';

/** Types the `deliveries` namespace for `t()`. Loaded lazily with its route (see `i18n/resources.ts`). */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly deliveries: typeof en;
  }
}
