import { createLazyRoute } from '@tanstack/react-router';
import { withNamespace } from '../../i18n/lazy-namespace';
import { AssetPage } from './asset-page';
import { documentStrings, plantStrings } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/plant/$assetId')({
  component: withNamespace(
    'plant',
    plantStrings,
    withNamespace('document-control', documentStrings, AssetPage),
  ),
});
