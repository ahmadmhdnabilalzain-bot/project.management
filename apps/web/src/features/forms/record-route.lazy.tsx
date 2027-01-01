import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from '../document-control/namespace';
import { formStrings } from './namespace';
import { RecordPage } from './record-page';

// The mark a signer makes is the same piece a submittal uses, with its words.
export const lazyRoute = createLazyRoute('/projects/$projectId/forms/$submissionId')({
  component: withNamespace(
    'document-control',
    documentControlStrings,
    withNamespace('forms', formStrings, RecordPage),
  ),
});
