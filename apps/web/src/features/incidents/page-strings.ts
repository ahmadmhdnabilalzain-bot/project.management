import type { ComponentType } from 'react';
import { withNamespace } from '../../i18n/lazy-namespace';
import { incidentStrings } from './namespace';

/** A page of the feature with its words. */
export const withIncidentStrings = (Page: ComponentType) =>
  withNamespace('incidents', incidentStrings, Page);
