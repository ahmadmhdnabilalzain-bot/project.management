import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from '../document-control/namespace';
import { DecisionPage } from './decision-page';
import './locale-types';
import { decisionStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/client-decisions/$decisionId')({
  // The file viewer and the refusals of a change use the document-control words.
  component: withNamespace(
    'decisions',
    decisionStrings,
    withNamespace('document-control', documentControlStrings, DecisionPage),
  ),
});
