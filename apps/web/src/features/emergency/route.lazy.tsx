import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { EmergencyPage } from './emergency-page';
import { emergencyStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/emergency')({
  component: withNamespace('emergency', emergencyStrings, EmergencyPage),
});
