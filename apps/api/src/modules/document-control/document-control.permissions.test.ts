import { DOCUMENT_CONTROL_PERMISSIONS } from '@pm/contracts';
import { PERMISSIONS } from '@pm/policy';
import { describe, expect, it } from 'vitest';

describe('document control permission constants', () => {
  it('are_all_strings_of_the_spec_01_catalogue', () => {
    const catalogue = new Set<string>(PERMISSIONS);
    for (const [name, permission] of Object.entries(DOCUMENT_CONTROL_PERMISSIONS)) {
      expect(catalogue.has(permission), `${name}: ${permission}`).toBe(true);
    }
  });
});
