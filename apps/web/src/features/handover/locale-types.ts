import type en from '../../locales/en/handover.json';

declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly handover: typeof en;
  }
}
