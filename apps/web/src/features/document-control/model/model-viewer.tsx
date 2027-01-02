import type { ModelManifest } from '@pm/contracts';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/ui';
import { useFormatters } from '../../../i18n/use-formatters';
import { ElementList } from './element-list';
import { ElementLinks, LinkedElements } from './element-links';
import { MeasurePanel } from './measure-panel';
import { storeysOf, type PickedElement, type Storey } from './model-parts';
import { boundsOf, type Cut } from './model-tools';
import type { Viewpoint } from './model-view';
import { SectionControl } from './section-control';
import { useMeasurement } from './use-measurement';
import { useElementLinks } from './use-element-links';
import { useModelPart, type RevisionOfDrawing } from './use-model';
import { useModelView } from './use-model-view';

const VIEWPOINTS: readonly Viewpoint[] = ['corner', 'top', 'front', 'side'];
/** A press that moves further than this is turning the model, not picking from it. */
const PICK_SLACK_PX = 6;
/** What one press of a zoom button is worth. */
const ZOOM_STEP = 1.25;

const storeyKey = (storey: Storey) => JSON.stringify([storey.name, storey.level]);

/** The model itself, with its storeys, its views and what is known of the element pressed. */
export function ModelViewer({
  of,
  manifest,
  onPartFailed,
}: {
  readonly of: RevisionOfDrawing;
  readonly manifest: ModelManifest;
  /** Offered beside "try again": a part that stays missing may have to be made anew. */
  readonly onPartFailed?: ReactNode;
}) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const { canvas, view, state, loaded, total, attempt, retry } = useModelView(
    manifest,
    useModelPart(of),
  );
  const storeys = useMemo(() => storeysOf(manifest), [manifest]);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<PickedElement>();
  const pressed = useRef<{ x: number; y: number }>(undefined);

  const shown = useMemo(() => {
    const visible = storeys.filter((storey) => !hidden.has(storeyKey(storey)));
    return new Set(visible.flatMap((storey) => storey.parts));
  }, [storeys, hidden]);
  useEffect(() => {
    view?.show(shown);
  }, [view, shown, loaded]);
  const bounds = useMemo(() => boundsOf(manifest.parts), [manifest]);
  const [cut, setCut] = useState<Cut>();
  useEffect(() => {
    view?.cut(cut);
  }, [view, cut]);
  const measurement = useMeasurement(view);
  const links = useElementLinks(of);
  // Every storey, hidden or not: a link is gone only when no part of the model holds its element.
  const everything = useCallback(
    () => view?.elements(new Set(manifest.parts.keys())) ?? [],
    [view, manifest],
  );
  // From what is to be shown, not from what the picture shows: that changes a moment later.
  const onScreen = useCallback(() => view?.elements(shown) ?? [], [view, shown]);

  if (state === 'unsupported') return <p role="alert">{t('model.unsupported')}</p>;

  const toggle = (key: string) => {
    const next = new Set(hidden);
    if (!next.delete(key)) next.add(key);
    setHidden(next);
    // What was picked or measured may be on the storey that just went.
    setPicked(undefined);
    measurement.clear();
  };
  const cutAt = (next: Cut | undefined) => {
    setCut(next);
    setPicked(undefined);
    measurement.clear();
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          {VIEWPOINTS.map((from) => (
            <Button key={from} variant="secondary" size="sm" onClick={() => view?.look(from)}>
              {t(`model.view.${from}`)}
            </Button>
          ))}
          <Button variant="secondary" size="sm" onClick={() => view?.zoom(ZOOM_STEP)}>
            {t('model.zoomIn')}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => view?.zoom(1 / ZOOM_STEP)}>
            {t('model.zoomOut')}
          </Button>
        </div>
        <div className="relative">
          <canvas
            key={attempt}
            ref={canvas}
            aria-label={t('model.canvas')}
            // Focusable for the arrow keys.
            role="application"
            tabIndex={0}
            // The page does not scroll under a finger that turns the model.
            className="block h-[60vh] w-full touch-none rounded-card border border-border bg-surface"
            onPointerDown={(event) => {
              pressed.current = { x: event.clientX, y: event.clientY };
            }}
            onPointerUp={(event) => {
              const start = pressed.current;
              pressed.current = undefined;
              if (!start) return;
              const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
              if (moved > PICK_SLACK_PX) return;
              const box = event.currentTarget.getBoundingClientRect();
              const x = event.clientX - box.left;
              const y = event.clientY - box.top;
              if (measurement.points) measurement.add(x, y);
              else setPicked(view?.pick(x, y));
            }}
          />
          {measurement.points && (
            // Marks what "the point in the middle" takes.
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 grid place-items-center text-2xl"
            >
              +
            </span>
          )}
        </div>
        <p role="status" className="mt-2 text-text-muted">
          {state === 'loading' &&
            t('model.loading', {
              loaded: format.number(loaded),
              total: format.number(total),
            })}
        </p>
        {state === 'failed' && (
          <div role="alert" className="mt-2 flex flex-wrap items-center gap-3">
            <p>{t('model.partFailed')}</p>
            <Button variant="secondary" size="sm" onClick={retry}>
              {t('model.tryAgain')}
            </Button>
            {onPartFailed}
          </div>
        )}
        {total < manifest.parts.length && <p className="mt-2">{t('model.leftOut')}</p>}
      </div>
      <div className="flex flex-col gap-4">
        <SectionControl bounds={bounds} cut={cut} onCut={cutAt} />
        <MeasurePanel
          points={measurement.points}
          onToggle={measurement.toggle}
          onCentre={() => {
            const picture = canvas.current;
            if (picture) measurement.add(picture.clientWidth / 2, picture.clientHeight / 2);
          }}
        />
        <section aria-live="polite" className="rounded-card border border-border p-4">
          <h2 className="font-semibold">{t('model.element')}</h2>
          {picked ? <Element element={picked} /> : <p>{t('model.press')}</p>}
          {picked && <ElementLinks key={picked.globalId} links={links} element={picked} />}
        </section>
        <fieldset className="rounded-card border border-border p-4">
          <legend className="font-semibold">{t('model.storeys')}</legend>
          {storeys.map((storey) => {
            const key = storeyKey(storey);
            return (
              <label key={key} className="flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={!hidden.has(key)}
                  onChange={() => {
                    toggle(key);
                  }}
                />
                <bdi>{storey.name ?? t('model.noStorey')}</bdi>
              </label>
            );
          })}
        </fieldset>
        <ElementList elements={onScreen} version={loaded} onPick={setPicked} />
        <LinkedElements
          links={links}
          elements={everything}
          isWhole={loaded === manifest.parts.length}
          onPick={setPicked}
        />
      </div>
    </div>
  );
}

function Element({ element }: { readonly element: PickedElement }) {
  const { t } = useTranslation('document-control');
  const rows = [
    ['model.class', element.ifcClass],
    ['model.name', element.name],
    ['model.tag', element.tag],
    ['model.id', element.globalId],
  ] as const;
  return (
    <dl className="break-words">
      {rows.map(
        ([label, value]) =>
          value !== null && (
            <div key={label} className="mt-2">
              <dt className="text-text-muted">{t(label)}</dt>
              <dd>
                <bdi>{value}</bdi>
              </dd>
            </div>
          ),
      )}
    </dl>
  );
}
