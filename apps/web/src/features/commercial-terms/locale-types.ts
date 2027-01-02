import type en from '../../locales/en/commercial-terms.json';

/** Types the `commercial-terms` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly 'commercial-terms': typeof en;
  }
}
