import type en from '../../locales/en/setup.json';

/** Types the `setup` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly setup: typeof en;
  }
}
