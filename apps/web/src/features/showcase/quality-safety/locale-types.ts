import type en from './locales/en.json';

declare module '../../../i18n/resources' {
  interface LazyNamespaces {
    'showcase-quality-safety': typeof en;
  }
}
