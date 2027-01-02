import type en from '../../locales/en/boq.json';

/** Types the `boq` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly boq: typeof en;
  }
}
