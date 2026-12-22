import { describe, expect, it } from 'vitest';
import { nextLink } from './next-link.js';

describe('nextLink', () => {
  it('links the served path, in the order given', () => {
    expect(nextLink('/v1/things', { limit: 50, parentId: 'a', cursor: 'b' })).toBe(
      '</api/v1/things?limit=50&parentId=a&cursor=b>; rel="next"',
    );
  });

  it('leaves out an absent parameter and encodes a value', () => {
    expect(nextLink('/v1/things', { limit: 2, parentId: undefined, cursor: 'a b>&' })).toBe(
      '</api/v1/things?limit=2&cursor=a+b%3E%26>; rel="next"',
    );
  });
});
