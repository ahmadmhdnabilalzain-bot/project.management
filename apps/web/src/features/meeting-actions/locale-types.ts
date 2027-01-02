import type en from '../../locales/en/meeting-actions.json';

declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly 'meeting-actions': typeof en;
  }
}
