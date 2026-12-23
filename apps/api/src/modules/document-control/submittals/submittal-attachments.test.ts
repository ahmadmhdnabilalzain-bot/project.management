import { createModuleSwitches } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { SUBMITTAL_REVISION_RECORD_TYPE } from './submittal.schema.js';

describe('files on a submittal revision, with the module switched off', () => {
  it('counts the revision as a record type of document control, so its files are blocked', () => {
    const switches = createModuleSwitches({
      name: 'test',
      // `quality` requires document control, so it goes off with it.
      disabledModules: () => ['document-control', 'quality'],
    });

    expect(switches.isRecordTypeEnabled(SUBMITTAL_REVISION_RECORD_TYPE)).toBe(false);
  });
});
