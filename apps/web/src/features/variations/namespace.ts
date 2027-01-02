import type { ComponentType } from 'react';
import { withNamespace } from '../../i18n/lazy-namespace';
import arVariations from '../../locales/ar/variations.json';
import enVariations from '../../locales/en/variations.json';
import { contractStrings } from '../contracts/namespace';
import { documentControlStrings } from '../document-control/namespace';

/**
 * The feature's strings, the contracts' for the names of contracts and refused commands, and
 * document control's for signing a decision.
 */
export const withVariationStrings = (Page: ComponentType) =>
  withNamespace(
    'contracts',
    contractStrings,
    withNamespace(
      'document-control',
      documentControlStrings,
      withNamespace('variations', { en: enVariations, ar: arVariations }, Page),
    ),
  );
