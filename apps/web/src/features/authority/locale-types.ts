import type en from '../../locales/en/authority.json';

/** Types the `authority` namespace for `t()`. Loaded lazily with its route (see `i18n/resources.ts`). */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly authority: typeof en;
  }
}
