/**
 * The company stamps on the sheet on screen, and the placing of one. Nothing is kept until the
 * person saves the place, so a tap can be put right. The server judges the place on the file.
 */
import type { DrawingRevision } from '@pm/contracts';
import { useState, type KeyboardEvent } from 'react';
import type { ProjectScope } from '../../../api/query-keys';
import { nudged } from '../pins/pin-place';
import type { SheetLayer, SheetPlace } from '../sheet-layer';
import { StampBar } from './stamp-bar';
import { StampMarks } from './stamp-marks';
import { usePlaceStamp, useStampList } from './stamp-queries';
import { StampList } from './stamps-card';

export interface PlacingStamp {
  readonly stampId: string;
  readonly name: string;
  readonly at?: SheetPlace;
}

interface State {
  readonly sheet: string;
  readonly placing?: PlacingStamp | undefined;
  readonly isSaved?: boolean;
  /** A new number moves the keyboard to the sheet. */
  readonly keysWanted?: number;
}

interface Shown {
  readonly scope: ProjectScope;
  readonly projectId: string;
  readonly drawingId: string;
  /** Left out while there is no sheet. */
  readonly revision: DrawingRevision | undefined;
}

/** Only a revision that is or was published can carry a stamp. */
const hasStamps = (revision: DrawingRevision): boolean =>
  revision.container === 'published' || revision.container === 'archived';

export function useStamps({ scope, projectId, drawingId, revision }: Shown) {
  const revisionId = revision && hasStamps(revision) ? revision.id : undefined;
  const sheet = { scope, projectId, drawingId, revisionId };
  const query = useStampList(sheet);
  const place = usePlaceStamp(sheet);
  const sheetKey = `${drawingId}:${revisionId ?? ''}`;
  const [state, setState] = useState<State>({ sheet: sheetKey });
  // What was begun on another drawing or revision counts as not begun.
  if (state.sheet !== sheetKey) setState({ sheet: sheetKey });
  const { placing, isSaved, keysWanted } = state.sheet === sheetKey ? state : {};
  const placed = query.data?.items ?? [];

  const takeKeys = (next: Omit<State, 'sheet' | 'keysWanted'>) => {
    setState((last) => ({ ...next, sheet: sheetKey, keysWanted: (last.keysWanted ?? 0) + 1 }));
  };
  const put = (at: SheetPlace) => {
    setState((last) => (last.placing ? { ...last, placing: { ...last.placing, at } } : last));
  };
  const cancel = () => {
    place.reset();
    takeKeys({});
  };
  const save = () => {
    const at = placing?.at;
    if (!placing || !at || place.isPending) return;
    place.mutate(
      { stampId: placing.stampId, page: at.page, x: at.x, y: at.y },
      {
        onSuccess: () => {
          takeKeys({ isSaved: true });
        },
      },
    );
  };

  const onKeyDown = (event: KeyboardEvent, centre: SheetPlace): boolean => {
    if (!placing || event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.key === 'Escape') {
      cancel();
    } else if (event.key === 'Enter') {
      // Without a pointer, the first press puts the stamp in the middle of the view.
      if (placing.at) save();
      else put(centre);
    } else {
      const next = nudged(placing.at ?? centre, event.key, event.shiftKey);
      if (!next) return false;
      put(next);
    }
    return true;
  };

  const view = {
    sheet,
    query,
    placed,
    mine: query.data?.mine ?? [],
    placing,
    isPlacing: placing !== undefined,
    isSaved: isSaved === true,
    isSaving: place.isPending,
    failure: placing ? place.error : null,
    start: (stampId: string, name: string) => {
      place.reset();
      takeKeys({ placing: { stampId, name } });
    },
    put,
    save,
    cancel,
  };

  // A sheet with nothing on it stays a plain one.
  const layer: SheetLayer | undefined =
    placed.length > 0 || placing
      ? {
          header: () => <StampBar stamps={view} />,
          toolbar: () => null,
          overlay: (page) => <StampMarks stamps={view} page={page} />,
          aside: <StampList stamps={view} />,
          isPanning: true,
          focus: undefined,
          keysWanted,
          onKeyDown,
        }
      : undefined;

  return { ...view, layer };
}

/** What the parts laid over and beside the sheet are given. */
export type StampsView = Omit<ReturnType<typeof useStamps>, 'layer'>;
