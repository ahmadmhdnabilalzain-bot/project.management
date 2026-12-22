import { describe, expect, it } from 'vitest';
import { markOf, rememberedLevel, rememberLevel, withoutMark } from './step-up-address';

describe('the page a step-up comes back to', () => {
  it.each(['//elsewhere.example/x', 'https://elsewhere.example/x', '/\\elsewhere.example'])(
    'is_home_for_%s',
    (location) => {
      expect(withoutMark(location)).toBe('/');
    },
  );

  it('keeps_the_path_query_and_hash_without_the_mark', () => {
    expect(withoutMark('/a?tab=1&step_up=wait&retry_in=2#top')).toBe('/a?tab=1#top');
    expect(markOf('/a?step_up=ok')).toBeNull();
    // A page's own parameter of that name is left alone.
    expect(withoutMark('/a?retry_in=2')).toBe('/a?retry_in=2');
  });

  it('remembers_the_level_and_takes_anything_else_for_the_ordinary_one', () => {
    rememberLevel(sessionStorage, 'pm-mfa');
    expect(rememberedLevel(sessionStorage)).toBe('pm-mfa');
    sessionStorage.setItem('pm.stepUpLevel', 'nonsense');
    expect(rememberedLevel(sessionStorage)).toBe('pm-password');
  });
});
