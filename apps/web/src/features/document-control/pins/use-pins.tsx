/**
 * The pins of the sheet on screen: what is chosen, what is being placed, and what is laid over the
 * sheet for it. A pin is kept only when the person saves its place, so a tap can be put right.
 */
import type { DrawingDetail, DrawingRevision, Pin } from '@pm/contracts';
import { useState, type KeyboardEvent } from 'react';
import type { ProjectScope } from '../../../api/query-keys';
import { useCan } from '../../../shell/permissions';
import type { SheetLayer, SheetPlace } from '../sheet-layer';
import { PinBar } from './pin-bar';
import { PinMarkers } from './pin-markers';
import { PinList } from './pins-card';
import { nudged } from './pin-place';
import { usePinChange, useSheetPins } from './pin-queries';
import { IDLE, usePinMode, type PinMode, type PinNotice } from './use-pin-mode';

export const PIN_VIEW = 'drawing_pin:view';

interface Shown {
  readonly scope: ProjectScope;
  readonly projectId: string;
  readonly drawing: DrawingDetail;
  /** Left out while there is no sheet to lay pins over. */
  readonly revision: DrawingRevision | undefined;
}

/** Only a revision that is or was published can carry a pin. */
const hasPins = (revision: DrawingRevision): boolean =>
  revision.container === 'published' || revision.container === 'archived';

/** A pin goes on the current published revision of a drawing that stands. */
const takesPins = (drawing: DrawingDetail, revision: DrawingRevision | undefined): boolean =>
  drawing.status !== 'void' &&
  revision !== undefined &&
  drawing.currentRevision?.id === revision.id;

export function usePins({ scope, projectId, drawing, revision }: Shown) {
  const can = useCan();
  const maySee = revision !== undefined && hasPins(revision) && can(PIN_VIEW);
  const isCurrent = takesPins(drawing, revision);
  const state = usePinMode(`${drawing.id}:${revision?.id ?? ''}`);
  const [showClosed, setShowClosed] = useState(false);
  const [focus, setFocus] = useState<SheetLayer['focus']>();
  const [keysWanted, setKeysWanted] = useState<number>();
  const sheet = {
    scope,
    projectId,
    drawingId: drawing.id,
    revisionId: maySee ? revision.id : undefined,
  };
  const query = useSheetPins(sheet, showClosed);
  const change = usePinChange(sheet);
  const pins = query.data?.pins ?? [];
  // A pin that is no longer there cannot be moved.
  const isGone =
    state.mode.kind === 'moving' &&
    query.data !== undefined &&
    !pins.some((pin) => state.mode.kind === 'moving' && pin.id === state.mode.pinId);
  const mode = isGone ? IDLE : state.mode;
  const chosenId = mode.kind === 'selected' || mode.kind === 'moving' ? mode.pinId : undefined;
  const chosen = pins.find((pin) => pin.id === chosenId);
  const isPlacing = mode.kind === 'adding' || mode.kind === 'moving';
  // Replaced or withdrawn while a place was being chosen: it can no longer be saved.
  const isReplaced = isPlacing && !isCurrent;
  const at = mode.kind === 'adding' || mode.kind === 'moving' ? mode.at : undefined;

  /** Another thing is being done: what went wrong before is not about it. */
  const go = (next: PinMode) => {
    change.reset();
    state.enter(next);
  };
  const takeKeys = () => {
    setKeysWanted((nonce) => (nonce ?? 0) + 1);
  };
  const { put } = state;
  /** The button that was pressed is gone with the change: the sheet takes the keys. */
  const done = (next: PinMode, notice: PinNotice) => () => {
    state.enter(next, notice);
    takeKeys();
  };
  const cancel = () => {
    go(mode.kind === 'moving' ? { kind: 'selected', pinId: mode.pinId } : IDLE);
  };

  const save = () => {
    if (!at || !revision || change.isPending) return;
    const place = { revisionId: revision.id, page: at.page, x: at.x, y: at.y };
    if (mode.kind === 'adding') {
      change.mutate(
        { kind: 'create', recordId: mode.recordId, place },
        { onSuccess: done(IDLE, 'saved') },
      );
    } else if (chosen) {
      change.mutate(
        { kind: 'move', pin: chosen, place },
        { onSuccess: done({ kind: 'selected', pinId: chosen.id }, 'saved') },
      );
    }
  };

  const onPlacingKey = (event: KeyboardEvent, centre: SheetPlace): boolean => {
    if (event.key === 'Escape') {
      cancel();
    } else if (isReplaced) {
      return false;
    } else if (event.key === 'Enter') {
      // Without a pointer, the first press puts the pin in the middle of the view.
      if (at) save();
      else put(centre);
    } else {
      const next = nudged(at ?? centre, event.key, event.shiftKey);
      if (!next) return false;
      put(next);
    }
    return true;
  };

  const onKeyDown = (event: KeyboardEvent, centre: SheetPlace): boolean => {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (isPlacing) return onPlacingKey(event, centre);
    if (event.key !== 'Escape' || mode.kind !== 'selected') return false;
    go(IDLE);
    return true;
  };

  // What failed on another sheet is not said here.
  const failure = state.isHere ? change.error : null;

  const pinsView = {
    projectId,
    pins,
    query,
    change,
    failure,
    notice: state.notice,
    mode,
    chosen,
    at,
    isPlacing,
    isReplaced,
    showClosed,
    setShowClosed,
    mayAdd:
      isCurrent &&
      (query.data?.mayAdd ?? false) &&
      can('drawing_pin:create') &&
      can('blocker:view'),
    mayChange: (pin: Pin) => isCurrent && pin.mayChange && can('drawing_pin:edit'),
    /** From the sheet: the pin is in view already. */
    select: (pin: Pin) => {
      go({ kind: 'selected', pinId: pin.id });
    },
    /** From a list: the sheet goes to it. */
    showOnSheet: (pin: Pin) => {
      go({ kind: 'selected', pinId: pin.id });
      setFocus((last) => ({
        page: pin.page,
        x: pin.x,
        y: pin.y,
        nonce: (last?.nonce ?? 0) + 1,
      }));
    },
    startAdding: (recordId: string, reference: string) => {
      go({ kind: 'adding', recordId, reference });
      takeKeys();
    },
    startMoving: (pin: Pin) => {
      go({ kind: 'moving', pinId: pin.id });
      takeKeys();
    },
    confirmPlace: (pin: Pin) => {
      const { revisionId, page, x, y } = pin;
      change.mutate(
        { kind: 'move', pin, place: { revisionId, page, x, y } },
        { onSuccess: done({ kind: 'selected', pinId: pin.id }, 'saved') },
      );
    },
    remove: (pin: Pin) => {
      change.mutate({ kind: 'remove', pin }, { onSuccess: done(IDLE, 'removed') });
    },
    deselect: () => {
      go(IDLE);
    },
    put,
    save,
    cancel,
  };

  // A sheet with nothing on it stays a plain one.
  const layer: SheetLayer | undefined =
    maySee && (pins.length > 0 || isPlacing || failure || state.notice)
      ? {
          header: () => <PinBar pins={pinsView} />,
          toolbar: () => null,
          overlay: (page) => <PinMarkers pins={pinsView} page={page.number} />,
          aside: <PinList pins={pinsView} />,
          isPanning: true,
          focus,
          keysWanted,
          onKeyDown,
        }
      : undefined;

  return { ...pinsView, maySee, layer, drawingId: drawing.id, scope };
}

export type Pins = ReturnType<typeof usePins>;
/** What the parts laid over and beside the sheet are given. */
export type PinsView = Omit<Pins, 'layer' | 'maySee' | 'drawingId' | 'scope'>;
