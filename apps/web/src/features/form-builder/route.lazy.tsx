import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { LibraryPage } from './library-page';
import { builderStrings } from './namespace';

export const lazyRoute = createLazyRoute('/form-templates')({
  component: withNamespace('formBuilder', builderStrings, LibraryPage),
});
