import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { documentControlStrings } from './namespace';
import { ScanPage } from './scan-page';

export const lazyRoute = createLazyRoute('/q/$token')({
  component: withNamespace('document-control', documentControlStrings, ScanPage),
});
