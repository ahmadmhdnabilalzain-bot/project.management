import type en from '../../locales/en/document-control.json';

/** Types the `document-control` namespace for `t()`. Loaded lazily with its route (see `i18n/resources.ts`). */
declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly 'document-control': typeof en;
  }
}
