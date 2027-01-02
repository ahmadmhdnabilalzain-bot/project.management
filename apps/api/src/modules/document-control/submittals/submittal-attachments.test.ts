import { createModuleSwitches } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { SUBMITTAL_REVISION_RECORD_TYPE } from './submittal.schema.js';
import { submittalRevisionFiles } from './submittal-attachments.js';
import type { Database } from '../../../platform/database/database.js';
import { createStub } from '../../../../test/support/create-stub.js';

describe('files on a submittal revision, with the module switched off', () => {
  it('counts the revision as a record type of document control, so its files are blocked', () => {
    const switches = createModuleSwitches({
      name: 'test',
      // `quality`, `hints` and `tendering` require document control, so they go off with it.
      disabledModules: () => ['document-control', 'quality', 'hints', 'tendering'],
    });

    expect(switches.isRecordTypeEnabled(SUBMITTAL_REVISION_RECORD_TYPE)).toBe(false);
  });
});

describe('files on a submittal revision', () => {
  it('ask for a canonical copy, which is what is reviewed and signed', () => {
    expect(submittalRevisionFiles(createStub<Database>({}))).toMatchObject({ canonicalCopy: true });
  });
});
