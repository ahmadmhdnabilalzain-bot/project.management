import type { ComponentType } from 'react';
import { withNamespace } from '../../i18n/lazy-namespace';
import arDeviations from '../../locales/ar/deviations.json';
import enDeviations from '../../locales/en/deviations.json';
import { contractStrings } from '../contracts/namespace';
import { documentControlStrings } from '../document-control/namespace';

/**
 * The feature's strings, the contracts' for the names of contracts and refused commands, and
 * document control's for signing a decision.
 */
export const withDeviationStrings = (Page: ComponentType) =>
  withNamespace(
    'contracts',
    contractStrings,
    withNamespace(
      'document-control',
      documentControlStrings,
      withNamespace('deviations', { en: enDeviations, ar: arDeviations }, Page),
    ),
  );
