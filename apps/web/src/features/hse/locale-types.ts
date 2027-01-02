import type en from '../../locales/en/hse.json';

/** Types the `hse` namespace for `t()`. Loaded lazily with its route (see `i18n/resources.ts`). */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly hse: typeof en;
  }
}
