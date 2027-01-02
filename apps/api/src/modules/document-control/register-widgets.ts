import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import type { Clock } from '../../platform/events/clock.js';
import type { WidgetProvider } from '../dashboards/widget-provider.js';
import { drawingStatusWidget } from './register/drawing.stats.js';
import { rfiStatusWidget } from './rfis/rfi.stats.js';
import { submittalStatusWidget } from './submittals/submittal.stats.js';

/** The sources of the register widgets this module owns: W05, W06 and W27. */
export const registerWidgets = (
  database: ScopedDatabase,
  clock: Clock,
): readonly WidgetProvider[] => [
  rfiStatusWidget(database, clock),
  submittalStatusWidget(database, clock),
  drawingStatusWidget(database),
];
