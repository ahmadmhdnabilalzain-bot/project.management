import type { ComponentType } from 'react';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from '../document-control/namespace';
import { defectStrings } from './namespace';

/** A page of the feature with its words; the names of the disciplines are document control's. */
export const withDefectStrings = (Page: ComponentType) =>
  withNamespace(
    'document-control',
    documentControlStrings,
    withNamespace('defects', defectStrings, Page),
  );
