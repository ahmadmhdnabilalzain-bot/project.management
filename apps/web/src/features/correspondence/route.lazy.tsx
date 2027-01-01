import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from '../document-control/namespace';
import { RegisterPage } from './register-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/document-control/correspondence')({
  component: withNamespace('document-control', documentControlStrings, RegisterPage),
});
