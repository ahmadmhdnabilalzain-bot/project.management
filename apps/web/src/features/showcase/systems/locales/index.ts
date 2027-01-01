import ar from './ar.json';
import en from './en.json';

export const systemsStrings = { en, ar };

declare module '../../../../i18n/resources' {
  interface LazyNamespaces {
    'showcase-systems': typeof en;
  }
}
