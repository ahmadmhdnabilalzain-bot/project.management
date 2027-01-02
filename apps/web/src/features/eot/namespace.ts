import type { ComponentType } from 'react';
import { withNamespace } from '../../i18n/lazy-namespace';
import arEot from '../../locales/ar/eot.json';
import enEot from '../../locales/en/eot.json';
import { contractStrings } from '../contracts/namespace';

/** The feature's strings, and the contracts' for the names of contracts and refused commands. */
export const withEotStrings = (Page: ComponentType) =>
  withNamespace('contracts', contractStrings, withNamespace('eot', { en: enEot, ar: arEot }, Page));
