import type en from '../../locales/en/risks.json';

/** Types the `risks` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly risks: typeof en;
  }
}
