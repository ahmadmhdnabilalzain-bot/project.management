import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { siteStrings } from './namespace';
import { WeatherPage } from './weather-page';

export const lazyRoute = createLazyRoute('/projects/$projectId/site/weather')({
  component: withNamespace('site', siteStrings, WeatherPage),
});
