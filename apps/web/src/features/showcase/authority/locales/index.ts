import ar from './ar.json';
import en from './en.json';

export const authorityStrings = { en, ar };

declare module '../../../../i18n/resources' {
  interface LazyNamespaces {
    'showcase-authority': typeof en;
  }
}
