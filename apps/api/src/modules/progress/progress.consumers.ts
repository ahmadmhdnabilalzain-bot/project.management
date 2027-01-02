import type { ModuleSwitches } from '@pm/contracts';
import type { ConsumerDefinition } from '../../platform/events/consumers/define-consumer.js';
import { progressAlertConsumer } from './alerts/alert.consumer.js';
import { progressSeriesConsumer } from './series/series.consumer.js';

/** Every event consumer of the module; none while progress is off. */
export function progressConsumers(switches: ModuleSwitches): readonly ConsumerDefinition[] {
  return switches.isEnabled('progress') ? [progressSeriesConsumer(), progressAlertConsumer()] : [];
}
