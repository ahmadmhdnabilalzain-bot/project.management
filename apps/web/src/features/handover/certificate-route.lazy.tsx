import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from '../document-control/namespace';
import { CertificatePage } from './certificate-page';
import { handoverStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/handover/certificates/$tocId')({
  // The signature's mark is the one of the submittals, with their words.
  component: withNamespace(
    'document-control',
    documentControlStrings,
    withNamespace('handover', handoverStrings, CertificatePage),
  ),
});
