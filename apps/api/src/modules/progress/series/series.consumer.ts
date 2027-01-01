import { progressEntryRecordedV1, progressNodeCertifiedV1 } from '@pm/contracts';
import type { ModuleSwitches } from '@pm/contracts';
import {
  type ConsumerDefinition,
  defineConsumer,
} from '../../../platform/events/consumers/define-consumer.js';
import { rebuildLeaf } from './series-build.js';

export const SERIES_CONSUMER = 'progress.series-builder';

const EVENTS = [progressEntryRecordedV1.type, progressNodeCertifiedV1.type];

/** Keeps the S-curve read model: a claim or a certification rebuilds the leaf it names. */
export function progressSeriesConsumer(): ConsumerDefinition {
  return defineConsumer({
    name: SERIES_CONSUMER,
    module: 'progress',
    subscribes: EVENTS,
    projectBound: EVENTS,
    ordering: 'none',
    runAs: { systemCapability: SERIES_CONSUMER },
    handler: async ({ tx, event }) => {
      const { tenantId, projectId } = event.envelope;
      if (projectId === null) throw new Error('A project-bound event always names its project.');
      const { wbs_node_id: wbsNodeId } = progressEntryRecordedV1.payload
        .pick({ wbs_node_id: true })
        .strip()
        .parse(event.payload);
      await rebuildLeaf(tx, { tenantId, projectId, wbsNodeId });
    },
  });
}

/** None while progress is off. */
export function progressConsumers(switches: ModuleSwitches): readonly ConsumerDefinition[] {
  return switches.isEnabled('progress') ? [progressSeriesConsumer()] : [];
}
