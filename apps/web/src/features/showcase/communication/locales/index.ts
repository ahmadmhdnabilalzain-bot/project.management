import ar from './ar.json';
import en from './en.json';

export const communicationStrings = { en, ar };

declare module '../../../../i18n/resources' {
  interface LazyNamespaces {
    'showcase-communication': typeof en;
  }
}
