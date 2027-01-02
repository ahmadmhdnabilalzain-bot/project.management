/**
 * What a screen may put on top of a sheet, such as review markup. The viewer knows the pages, the
 * zoom and how the sheet is moved; what is drawn on it belongs to whoever hands this in.
 */
import type { KeyboardEvent, ReactNode } from 'react';

export interface SheetPageBox {
  readonly number: number;
  /** Width over height of the page as displayed. */
  readonly aspect: number;
  /** The page's own size, in points, as displayed. */
  readonly points: { readonly width: number; readonly height: number };
}

/** A place on a page, as fractions from its top left. */
export interface SheetPlace {
  readonly page: number;
  readonly x: number;
  readonly y: number;
}

export interface SheetLayer {
  /** What the sheet is and how it stands; `leave` is given while it fills the window. */
  readonly header: (leave: (() => void) | undefined) => ReactNode;
  /** Tools on the same bar as the pages and zoom. */
  readonly toolbar: () => ReactNode;
  /** Laid exactly over the drawn page, at any zoom. The sheet is never mirrored. */
  readonly overlay: (page: SheetPageBox) => ReactNode;
  /** Beside the sheet while it fills the window. */
  readonly aside: ReactNode;
  /** Whether dragging moves the sheet; otherwise it is the layer's to use. */
  readonly isPanning: boolean;
  /** Turns to a page and brings a place on it into view. A new `nonce` asks again. */
  readonly focus: (SheetPlace & { readonly nonce: number }) | undefined;
  /** A new number moves the keyboard to the sheet, for a layer that is about to be driven by it. */
  readonly keysWanted?: number | undefined;
  /** A key pressed on the sheet; `centre` is the middle of what is in view. True when used. */
  readonly onKeyDown: (event: KeyboardEvent, centre: SheetPlace) => boolean;
}
