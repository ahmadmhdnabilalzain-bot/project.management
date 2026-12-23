import type en from '../../locales/en/org-chart.json';

/** Types the `org-chart` namespace for `t()`. Loaded lazily with its route. */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly 'org-chart': typeof en;
  }
}
