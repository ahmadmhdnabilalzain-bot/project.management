/**
 * What is being done with the pins of one sheet. A place is a point of that sheet only, so what was
 * begun on another drawing or revision counts as not begun.
 */
import { useState } from 'react';
import type { SheetPlace } from '../sheet-layer';

export type PinMode =
  | { readonly kind: 'idle' }
  | { readonly kind: 'selected'; readonly pinId: string }
  | {
      readonly kind: 'adding';
      readonly recordId: string;
      readonly reference: string;
      readonly at?: SheetPlace;
    }
  | {
      readonly kind: 'moving';
      readonly pinId: string;
      /** The version the move began on: a save made on a newer one would undo somebody's change. */
      readonly rowVersion: number;
      readonly at?: SheetPlace;
    };

export const IDLE: PinMode = { kind: 'idle' };

/** What was just done, for a person who cannot see the sheet change. */
export type PinNotice = 'saved' | 'removed';

interface State {
  readonly sheet: string;
  readonly mode: PinMode;
  readonly notice?: PinNotice | undefined;
}

export function usePinMode(sheet: string) {
  const [state, setState] = useState<State>({ sheet, mode: IDLE });
  const isHere = state.sheet === sheet;
  return {
    mode: isHere ? state.mode : IDLE,
    notice: isHere ? state.notice : undefined,
    /** Whether anything was done on this sheet, such as a change that could have failed. */
    isHere,
    enter: (mode: PinMode, notice?: PinNotice) => {
      setState({ sheet, mode, notice });
    },
    put: (at: SheetPlace) => {
      setState((now) =>
        now.mode.kind === 'adding' || now.mode.kind === 'moving'
          ? { ...now, mode: { ...now.mode, at } }
          : now,
      );
    },
  };
}
