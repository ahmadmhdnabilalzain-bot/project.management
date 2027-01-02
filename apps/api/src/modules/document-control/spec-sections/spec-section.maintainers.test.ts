import { describe, expect, it } from 'vitest';
import { assertMayMaintainIndex } from './spec-section.maintainers.js';

describe('the refusal of a project-wide document setting', () => {
  // Baseline sets, routing rules and the file checks use the same guard as the index.
  it('says_who_may_change_it_without_naming_the_specification_index', () => {
    expect(() => { assertMayMaintainIndex(undefined); }).toThrow(
      'Only the lead consultant and the client side may change this.',
    );
  });
});
