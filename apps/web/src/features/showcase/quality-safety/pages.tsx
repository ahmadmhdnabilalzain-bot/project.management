/** Every screen of the area, each with the area's words. */
import type { ComponentType } from 'react';
import { withNamespace } from '../../../i18n/lazy-namespace';
import type { PageProps } from '../define-area';
import { strings } from './locales';
import { CubesScreen } from './screens/cubes';
import { EmergencyScreen } from './screens/emergency';
import { InspectionsScreen } from './screens/inspections';
import { NcrsScreen } from './screens/ncrs';
import { PermitsScreen } from './screens/permits';
import { QualityOverviewScreen } from './screens/quality-overview';
import { SafetyOverviewScreen } from './screens/safety-overview';
import { IncidentsScreen } from './screens/incidents';
import { ObservationsScreen, TalksScreen } from './screens/safety-registers';
import { SnagsScreen } from './screens/snags';

const worded = (screen: ComponentType<PageProps>) =>
  withNamespace('showcase-quality-safety', strings, screen);

function Work(props: PageProps) {
  return <InspectionsScreen kind="work" {...props} />;
}
function Material(props: PageProps) {
  return <InspectionsScreen kind="material" {...props} />;
}

export const QualityOverview = worded(QualityOverviewScreen);
export const WorkInspections = worded(Work);
export const MaterialInspections = worded(Material);
export const Ncrs = worded(NcrsScreen);
export const Cubes = worded(CubesScreen);
export const Snags = worded(SnagsScreen);
export const SafetyOverview = worded(SafetyOverviewScreen);
export const Permits = worded(PermitsScreen);
export const Talks = worded(TalksScreen);
export const Observations = worded(ObservationsScreen);
export const Incidents = worded(IncidentsScreen);
export const Emergency = worded(EmergencyScreen);
