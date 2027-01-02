/** Where a placed stamp stands on its page, as fractions from the top left. Arithmetic only. */
export interface PlacedBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The box of a printed size, in points, with its top left corner at the fractions given. */
export function placedBox(
  at: { readonly x: number; readonly y: number },
  size: { readonly width: number; readonly height: number },
  page: { readonly width: number; readonly height: number },
): PlacedBox {
  return { x: at.x, y: at.y, width: size.width / page.width, height: size.height / page.height };
}

/** Boxes that only touch do not cover each other. */
export function covers(a: PlacedBox, b: PlacedBox): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}
