import type { ComponentType } from 'react';
import { withNamespace } from '../../i18n/lazy-namespace';
import arVariations from '../../locales/ar/variations.json';
import enVariations from '../../locales/en/variations.json';
import { contractStrings } from '../contracts/namespace';

/** The feature's strings, and the contracts' for the names of contracts and refused commands. */
export const withVariationStrings = (Page: ComponentType) =>
  withNamespace(
    'contracts',
    contractStrings,
    withNamespace('variations', { en: enVariations, ar: arVariations }, Page),
  );
