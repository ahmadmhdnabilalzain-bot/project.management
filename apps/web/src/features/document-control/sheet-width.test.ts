import { describe, expect, it } from 'vitest';
import { BOUNCE_MS, followWidth, type FrameWidth } from './sheet-width';

const start: FrameWidth = { width: 0, before: 0, at: 0 };

describe('the width a sheet is drawn at', () => {
  const wide = followWidth(start, 800, 10);
  const narrow = followWidth(wide, 785, 20);

  it('follows_a_frame_that_gets_narrower', () => {
    expect(narrow.width).toBe(785);
  });

  it('does_not_follow_a_change_that_only_undoes_the_one_before', () => {
    expect(followWidth(narrow, 800, 30)).toBe(narrow);
  });

  it('follows_it_when_it_comes_later_and_so_from_the_reader', () => {
    expect(followWidth(narrow, 800, 20 + BOUNCE_MS).width).toBe(800);
  });

  it('follows_back_a_change_too_large_to_be_a_scrollbar', () => {
    // A full-page capture or a passing layout narrows the frame for a moment.
    const small = followWidth(wide, 200, 20);
    expect(followWidth(small, 800, 30).width).toBe(800);
  });

  it('follows_a_new_width_at_once', () => {
    expect(followWidth(narrow, 900, 30).width).toBe(900);
  });

  it('keeps_the_same_state_for_the_same_width', () => {
    expect(followWidth(narrow, 785, 30)).toBe(narrow);
  });
});
