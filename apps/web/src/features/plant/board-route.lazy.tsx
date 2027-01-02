import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { CertificateBoardPage } from './certificate-board-page';
import { plantStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/plant/certificates')({
  component: withNamespace('plant', plantStrings, CertificateBoardPage),
});
