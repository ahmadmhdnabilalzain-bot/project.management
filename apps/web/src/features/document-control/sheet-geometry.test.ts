import { describe, expect, it } from 'vitest';
import {
  MAX_DETAIL_PIXELS,
  MAX_PAGE_SIDE,
  pageScale,
  regionRatio,
  visibleRegion,
} from './sheet-geometry';

const A1 = { width: 2384, height: 1684 };

describe('sheet geometry', () => {
  it('draws_the_whole_page_sharp_while_it_fits_the_budget', () => {
    expect(pageScale(A1, 900, 2)).toEqual({ scale: (900 / 2384) * 2, isSharp: true });
  });

  it('caps_the_page_and_says_it_is_not_sharp_when_zoomed', () => {
    const { scale, isSharp } = pageScale(A1, 3600, 2);
    expect(isSharp).toBe(false);
    expect(Math.round(A1.width * scale)).toBe(MAX_PAGE_SIDE);
  });

  it('keeps_a_large_region_within_the_pixel_budget', () => {
    const region = { width: 2500, height: 1400 };
    const ratio = regionRatio(region, 3);
    expect(region.width * ratio * region.height * ratio).toBeLessThanOrEqual(MAX_DETAIL_PIXELS + 1);
    expect(regionRatio({ width: 900, height: 600 }, 2)).toBe(2);
  });

  it('takes_the_part_of_the_page_that_is_on_screen', () => {
    const page = { width: 3600, height: 2543 };
    const frame = { scrollLeft: 100.6, scrollTop: 0, clientWidth: 900, clientHeight: 630 };
    expect(visibleRegion(frame, page)).toEqual({ x: 100, y: 0, width: 900, height: 630 });
    expect(visibleRegion({ ...frame, scrollLeft: 3000 }, page)).toMatchObject({ width: 600 });
  });
});
