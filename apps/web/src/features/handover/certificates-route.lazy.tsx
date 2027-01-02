import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { CertificatesPage } from './certificates-page';
import { handoverStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/handover/certificates')({
  component: withNamespace('handover', handoverStrings, CertificatesPage),
});
