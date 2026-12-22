/** A frame that grows back this soon after shrinking is answering the sheet, not the reader. */
export const BOUNCE_MS = 1_000;
/** No scrollbar is wider than this. A larger change is the layout's, and is always followed. */
export const SCROLLBAR_PX = 24;

export interface FrameWidth {
  readonly width: number;
  readonly before: number;
  readonly at: number;
  /** The width last tried by `settleWidth`, so that it is not tried twice. */
  readonly tried?: number;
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
  return isBounce ? last : { ...last, width: measured, before: last.width, at: now };
}

/**
 * The frame has been still for `BOUNCE_MS`: draw at the width it really has, so that a bounce that
 * was not followed does not leave the sheet narrow. Each width is tried once. Where drawing at it
 * brings the scrollbar back, the next call changes nothing, so this cannot loop.
 */
export function settleWidth(last: FrameWidth, measured: number, now: number): FrameWidth {
  if (measured === last.width || measured === last.tried) return last;
  return { width: measured, before: last.width, at: now, tried: measured };
}
