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

/**
 * The box grown by `height` on the side the reader sees as the bottom: the box is stored before
 * the page is turned.
 */
export function grownDownward(box: Box, rotation: Rotation, height: number): Box {
  switch (rotation) {
    case 0:
      return { ...box, y: box.y - height, height: box.height + height };
    case 90:
      return { ...box, width: box.width + height };
    case 180:
      return { ...box, height: box.height + height };
    case 270:
      return { ...box, x: box.x - height, width: box.width + height };
  }
}

/** `[left, bottom, right, top]`, in either corner order. */
export type Corners = readonly [number, number, number, number];

/** `outer` applied after `inner`. */
function after(outer: Matrix, inner: Matrix): Matrix {
  const [a, b, c, d, e, f] = outer;
  const [g, h, i, j, k, l] = inner;
  return [
    a * g + c * h,
    b * g + d * h,
    a * i + c * j,
    b * i + d * j,
    a * k + c * l + e,
    b * k + d * l + f,
  ];
}

const TURNS: Readonly<Record<Rotation, Matrix>> = {
  0: [1, 0, 0, 1, 0, 0],
  90: [0, 1, -1, 0, 0, 0],
  180: [-1, 0, 0, -1, 0, 0],
  270: [0, -1, 1, 0, 0, 0],
};

/**
 * The matrix that draws an annotation's appearance in its rectangle (ISO 32000, 12.5.5): the
 * box, after the appearance's own matrix, is stretched onto the rectangle. `undefined` when
 * either has no area, so nothing would show.
 */
export function appearanceMatrix(box: Corners, own: Matrix, rect: Corners): Matrix | undefined {
  const [left, bottom, right, top] = box;
  const [a, b, c, d, e, f] = own;
  const corners = [
    [left, bottom],
    [right, bottom],
    [left, top],
    [right, top],
  ] as const;
  const xs = corners.map(([x, y]) => a * x + c * y + e);
  const ys = corners.map(([x, y]) => b * x + d * y + f);
  const width = Math.max(...xs) - Math.min(...xs);
  const height = Math.max(...ys) - Math.min(...ys);
  const [x1, y1, x2, y2] = rect;
  if (width === 0 || height === 0 || x1 === x2 || y1 === y2) return undefined;
  const sx = Math.abs(x2 - x1) / width;
  const sy = Math.abs(y2 - y1) / height;
  return [
    sx,
    0,
    0,
    sy,
    Math.min(x1, x2) - sx * Math.min(...xs),
    Math.min(y1, y2) - sy * Math.min(...ys),
  ];
}

/** An annotation that does not turn with its page stays upright, hung from its top left corner. */
export function keepUpright(matrix: Matrix, rect: Corners, rotation: Rotation): Matrix {
  const x = Math.min(rect[0], rect[2]);
  const y = Math.max(rect[1], rect[3]);
  return after([1, 0, 0, 1, x, y], after(TURNS[rotation], after([1, 0, 0, 1, -x, -y], matrix)));
}
