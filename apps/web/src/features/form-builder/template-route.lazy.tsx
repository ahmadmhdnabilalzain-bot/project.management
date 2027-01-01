import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { builderStrings } from './namespace';
import { TemplatePage } from './template-page';

export const lazyRoute = createLazyRoute('/form-templates/$definitionId')({
  component: withNamespace('formBuilder', builderStrings, TemplatePage),
});
