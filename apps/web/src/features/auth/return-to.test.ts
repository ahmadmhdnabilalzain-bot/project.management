import { describe, expect, it } from 'vitest';
import { sanitizeReturnTo } from './return-to';

describe('where to go after sign-in', () => {
  it.each([
    '/.//evil.example',
    '/..//evil.example',
    '/%2e%2e//evil.example',
    '/a/..//evil.example',
  ])('never_gives_a_path_a_browser_reads_as_another_site: %s', (value) => {
    expect(sanitizeReturnTo(value)).toBe('/');
  });

  it('keeps_a_path_of_this_app_with_its_query_and_fragment', () => {
    expect(sanitizeReturnTo('/projects/x?rev=2#top')).toBe('/projects/x?rev=2#top');
  });
});
