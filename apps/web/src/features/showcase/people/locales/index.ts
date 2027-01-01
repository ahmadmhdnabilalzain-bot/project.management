import ar from './ar.json';
import en from './en.json';

export const peopleStrings = { en, ar };

declare module '../../../../i18n/resources' {
  interface LazyNamespaces {
    'showcase-people': typeof en;
  }
}
