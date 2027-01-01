import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { CertificatePage } from './certificate-page';
import { handoverStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/handover/certificates/$tocId')({
  component: withNamespace('handover', handoverStrings, CertificatePage),
});
