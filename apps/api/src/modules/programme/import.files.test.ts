/**
 * Who may reach a file of an import. Asked of the registration itself: no role that a session test
 * can seat reads the schedule without importing and is not also refused the file for another reason.
 */
import { describe, expect, it } from 'vitest';
import { programmeImportAttachments } from './import.files.js';

describe('the files of an import', () => {
  it('are_seen_and_added_only_by_who_may_import', () => {
    const registration = programmeImportAttachments({} as never, {} as never);

    expect(registration).toMatchObject({
      parentViewPermission: 'schedule:import',
      parentWritePermission: 'schedule:import',
    });
  });
});
