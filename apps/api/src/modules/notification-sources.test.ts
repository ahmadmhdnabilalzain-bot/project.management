import { WORKFLOW_ENGINE_RECORD_TYPES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { switchesWithOff } from '../../test/support/module-switches.js';
import type { ScopedDatabase } from '../platform/database/deferred-database.js';
import { notificationSources } from './notification-sources.js';

const database = {} as ScopedDatabase;
const logger = { warn: () => undefined };

describe('the real notification sources', () => {
  it('describe every record type that runs on the approval engine', () => {
    const { describers } = notificationSources(switchesWithOff(), database, logger);

    expect(WORKFLOW_ENGINE_RECORD_TYPES.filter((type) => !describers.has(type))).toEqual([]);
  });

  it('stop start-up when an engine record type has no describer', () => {
    expect(() =>
      notificationSources(switchesWithOff(), database, logger, ['submittal', 'capa']),
    ).toThrow('Record types with no describer: capa');
  });

  it('ask no describer of a type whose module is switched off', () => {
    const switches = {
      ...switchesWithOff(),
      isRecordTypeEnabled: (type: string) => type !== 'ncr',
    };

    expect(() => notificationSources(switches, database, logger, ['ncr'])).not.toThrow();
  });

  it('plan an answer to the submitter when a record is returned or closed', () => {
    const { types } = notificationSources(switchesWithOff(), database, logger);

    expect(types.eventTypes).toEqual(
      expect.arrayContaining(['workflow.returned.v1', 'workflow.closed.v1']),
    );
  });
});
