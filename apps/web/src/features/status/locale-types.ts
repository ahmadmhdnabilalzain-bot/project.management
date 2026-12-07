import type en from '../../locales/en/status.json';

/** Types the `status` namespace for `t()`. Loaded lazily with its route (see `i18n/resources.ts`). */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly status: typeof en;
  }
}
