/** A frame that grows back this soon after shrinking is answering the sheet, not the reader. */
export const BOUNCE_MS = 1_000;
/** No scrollbar is wider than this. A larger change is the layout's, and is always followed. */
export const SCROLLBAR_PX = 24;

export interface FrameWidth {
  readonly width: number;
  readonly before: number;
  readonly at: number;
}

/**
 * The width to draw at, after the frame was measured again.
 *
 * A sheet can change the width of its own frame: taller, it brings a scrollbar in; the frame gets
 * narrower, the sheet shorter, the scrollbar goes, the frame gets wider, for ever. A change that only
 * undoes the one just before is therefore not followed. Getting narrower always is, so the sheet
 * never ends up wider than its frame.
 */
export function followWidth(last: FrameWidth, measured: number, now: number): FrameWidth {
  if (measured === last.width) return last;
  const growth = measured - last.width;
  const isBounce =
    measured === last.before && growth > 0 && growth <= SCROLLBAR_PX && now - last.at < BOUNCE_MS;
  return isBounce ? last : { width: measured, before: last.width, at: now };
}
