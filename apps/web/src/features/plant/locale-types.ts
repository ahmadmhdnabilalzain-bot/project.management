import type en from '../../locales/en/plant.json';

/** Types the `plant` namespace for `t()`. Loaded lazily with its routes. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly plant: typeof en;
  }
}
