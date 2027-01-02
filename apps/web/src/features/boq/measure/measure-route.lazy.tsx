import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../../i18n/lazy-namespace';
import { documentControlStrings } from '../../document-control/namespace';
import { boqStrings } from '../namespace';
import { MeasurePage } from './measure-page';
import { MEASURE_PATH } from './paths';

export const lazyRoute = createLazyRoute(MEASURE_PATH)({
  // The viewer speaks with the drawing register's words.
  component: withNamespace(
    'boq',
    boqStrings,
    withNamespace('document-control', documentControlStrings, MeasurePage),
  ),
});
