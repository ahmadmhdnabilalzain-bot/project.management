import { withNamespace } from '../../i18n/lazy-namespace';
import arOverview from '../../locales/ar/overview.json';
import enOverview from '../../locales/en/overview.json';
import { documentControlStrings } from '../document-control/namespace';
import { ProjectFacts } from './project-facts';
import { ProjectOverview } from './project-overview';

/** Loaded on demand by the project front page, so none of it is in the first download. */
export const Overview = withNamespace(
  'document-control',
  documentControlStrings,
  withNamespace('overview', { en: enOverview, ar: arOverview }, ProjectOverview),
);

export const Facts = withNamespace('overview', { en: enOverview, ar: arOverview }, ProjectFacts);
