import type { ComponentType } from 'react';
import { withNamespace } from '../../i18n/lazy-namespace';
import arDeviations from '../../locales/ar/deviations.json';
import enDeviations from '../../locales/en/deviations.json';
import { contractStrings } from '../contracts/namespace';

/** The feature's strings, and the contracts' for the names of contracts and refused commands. */
export const withDeviationStrings = (Page: ComponentType) =>
  withNamespace(
    'contracts',
    contractStrings,
    withNamespace('deviations', { en: enDeviations, ar: arDeviations }, Page),
  );
