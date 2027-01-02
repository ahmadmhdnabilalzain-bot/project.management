/**
 * Measuring on the sheet on screen: the tool in hand, the outline being drawn, what is chosen, and
 * the layer the viewer lays over the page for it. Nothing is kept until the person saves it.
 */
import type { BoqMeasurement, BoqSheetMeasures } from '@pm/contracts';
import { useState, type KeyboardEvent } from 'react';
import type { SheetLayer, SheetPlace } from '../../document-control/sheet-layer';
import { afterKey, pointAt, withPoint, type Draft, type Point, type Tool } from './draft';
import { MeasureBar, MeasureTools } from './measure-bar';
import { MeasureList } from './measure-list';
import { MeasureOverlay } from './measure-overlay';
import { useMeasureChange, type SheetOfDrawing } from './measure-queries';

export type Asking =
  | { readonly kind: 'scale' }
  | { readonly kind: 'save' }
  | { readonly kind: 'edit'; readonly measurement: BoqMeasurement }
  | undefined;

export function useMeasure(
  sheet: SheetOfDrawing,
  page: number,
  data: BoqSheetMeasures | undefined,
  showPage: (page: number) => void,
) {
  const change = useMeasureChange(sheet);
  const [draft, setDraft] = useState<Draft>();
  const [asking, setAsking] = useState<Asking>();
  const [chosenId, setChosenId] = useState<string>();
  const [focus, setFocus] = useState<SheetLayer['focus']>();
  const [keysWanted, setKeysWanted] = useState<number>();
  const size = data?.size ?? undefined;
  const measurements = data?.measurements ?? [];
  // A point belongs to the page it was put on.
  const drawing = draft?.page === page ? draft : undefined;

  const takeKeys = () => {
    setKeysWanted((nonce) => (nonce ?? 0) + 1);
  };
  const start = (tool: Tool) => {
    change.reset();
    setChosenId(undefined);
    setDraft({ tool, page, points: [] });
    takeKeys();
  };
  const cancel = () => {
    change.reset();
    setDraft(undefined);
    setAsking(undefined);
    takeKeys();
  };
  const put = (point: Point) => {
    setDraft((before) => before && withPoint(before, point));
  };
  const finish = () => {
    change.reset();
    setAsking({ kind: drawing?.tool === 'scale' ? 'scale' : 'save' });
  };
  const show = (measurement: BoqMeasurement) => {
    const first = measurement.points[0];
    setChosenId(measurement.id);
    if (!first || !size) return;
    setFocus((last) => ({
      page: measurement.page,
      x: first.x / size.width,
      y: first.y / size.height,
      nonce: (last?.nonce ?? 0) + 1,
    }));
  };

  const onKeyDown = (event: KeyboardEvent, centre: SheetPlace): boolean => {
    if (event.ctrlKey || event.metaKey || event.altKey || !drawing || !size) return false;
    if (centre.page !== page) return false;
    if (event.key === 'Escape') {
      cancel();
      return true;
    }
    const next = afterKey(drawing, event.key, {
      isFar: event.shiftKey,
      centre: pointAt(size, centre.x, centre.y),
      size,
    });
    if (next === undefined) return false;
    setDraft(next);
    return true;
  };

  const measure = {
    sheet,
    page,
    data,
    size,
    measurements,
    draft: drawing,
    asking,
    chosenId,
    change,
    mayMeasure: data?.mayMeasure === true && size !== undefined,
    start,
    cancel,
    put,
    finish,
    show,
    setDraft,
    setAsking,
    /** A change was kept: the outline and the question are done with. */
    done: () => {
      setDraft(undefined);
      setAsking(undefined);
      takeKeys();
    },
  };

  const layer: SheetLayer = {
    header: () => <MeasureBar measure={measure} />,
    toolbar: () => <MeasureTools measure={measure} />,
    overlay: (box) => <MeasureOverlay measure={measure} page={box.number} onShown={showPage} />,
    aside: <MeasureList measure={measure} />,
    isPanning: true,
    focus,
    keysWanted,
    onKeyDown,
  };
  return { ...measure, layer };
}

export type Measure = Omit<ReturnType<typeof useMeasure>, 'layer'>;
