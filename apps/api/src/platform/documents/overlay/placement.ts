/**
 * Where an overlay page goes on a source page. The overlay is drawn as the reader sees the page
 * (crop box, after rotation); the source stores its content before rotation, so the overlay is
 * turned back. No PDF library here: only the arithmetic.
 */

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export type Rotation = 0 | 90 | 180 | 270;

/** `[a b c d e f]` of the PDF `cm` operator. */
export type Matrix = readonly [number, number, number, number, number, number];

export function rotationOf(angle: number): Rotation {
  const turned = ((angle % 360) + 360) % 360;
  if (turned !== 0 && turned !== 90 && turned !== 180 && turned !== 270) {
    throw new RangeError('A page is rotated by a multiple of 90 degrees.');
  }
  return turned;
}

/** The crop box, cut to the sheet, as every reader does. */
export function visibleBox(media: Box, crop: Box): Box {
  const x = Math.max(media.x, crop.x);
  const y = Math.max(media.y, crop.y);
  const width = Math.min(media.x + media.width, crop.x + crop.width) - x;
  const height = Math.min(media.y + media.height, crop.y + crop.height) - y;
  if (width <= 0 || height <= 0) throw new RangeError('The page shows nothing of its sheet.');
  return { x, y, width, height };
}

export function displayedSize({ width, height }: Box, rotation: Rotation): Size {
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };
}

/** The matrix that draws an overlay of size `overlay` over the whole visible page. */
export function placementMatrix(box: Box, rotation: Rotation, overlay: Size): Matrix {
  const shown = displayedSize(box, rotation);
  const sx = shown.width / overlay.width;
  const sy = shown.height / overlay.height;
  const { x, y, width, height } = box;
  switch (rotation) {
    case 0:
      return [sx, 0, 0, sy, x, y];
    case 90:
      return [0, sx, -sy, 0, x + width, y];
    case 180:
      return [-sx, 0, 0, -sy, x + width, y + height];
    case 270:
      return [0, -sx, sy, 0, x, y + height];
  }
}
