import type en from '../../locales/en/programme.json';

/** Types the `programme` namespace for `t()`. Loaded lazily with its route (see `i18n/resources.ts`). */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly programme: typeof en;
  }
}
