import { blockerRaisedV1, workflowStepOpenedV1 } from '@pm/contracts';
import { describe, expect, it, vi } from 'vitest';
import { switchesWithOff } from '../../../test/support/module-switches.js';
import { deferredDatabase } from '../database/deferred-database.js';
import { assertPoolFits } from './consumers/pool-fit.js';
import { registeredConsumers } from './registered-consumers.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

describe('registeredConsumers', () => {
  it('runs the notification planner, for the events of the notification types', () => {
    const planner = registeredConsumers(logger, switchesWithOff(), deferredDatabase()).find(
      ({ name }) => name === 'notifications.planner',
    );

    expect(planner?.subscribes).toEqual([workflowStepOpenedV1.type, blockerRaisedV1.type]);
  });

  it('fits the smallest pool a deployment uses', () => {
    expect(() => {
      assertPoolFits(registeredConsumers(logger, switchesWithOff(), deferredDatabase()), 5);
    }).not.toThrow();
  });
});
