import type en from '../../locales/en/emergency.json';

/** Types the `emergency` namespace for `t()`. Loaded lazily with its route. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly emergency: typeof en;
  }
}
