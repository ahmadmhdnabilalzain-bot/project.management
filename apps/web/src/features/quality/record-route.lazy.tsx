import { createLazyRoute } from '@tanstack/react-router';
import { InspectionPage } from './inspection-page';
import { withQualityStrings } from './page-strings';

export const lazyRoute = createLazyRoute('/projects/$projectId/quality/inspections/$inspectionId')({
  component: withQualityStrings(InspectionPage),
});
