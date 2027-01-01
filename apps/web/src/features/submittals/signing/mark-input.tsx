import { useEffect, useId, useRef, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, TextField } from '../../../components/ui';
import type { MarkDraft } from './mark';

const WIDTH = 480;
const HEIGHT = 160;
/** A name is a line, not a paragraph. */
const NAME_MAX = 80;

/** The signer's mark: their typed name, or a drawing. Typing is the way that needs no pointer. */
export function MarkInput({
  mark,
  error,
  onChange,
}: {
  readonly mark: MarkDraft;
  readonly error: string | undefined;
  readonly onChange: (mark: MarkDraft) => void;
}) {
  const { t } = useTranslation('document-control');
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{t('submittals.sign.mark')}</legend>
      <div className="flex gap-4">
        {(['typed', 'drawn'] as const).map((kind) => (
          <label key={kind} className="flex min-h-11 cursor-pointer items-center gap-2">
            <input
              type="radio"
              name={name}
              checked={mark.kind === kind}
              onChange={() => {
                onChange({ ...mark, kind });
              }}
              className="size-5 accent-accent"
            />
            {t(`submittals.sign.${kind}`)}
          </label>
        ))}
      </div>
      {mark.kind === 'typed' ? (
        <TextField
          label={t('submittals.sign.name')}
          dir="auto"
          autoComplete="name"
          maxLength={NAME_MAX}
          value={mark.name}
          error={error}
          onChange={(event) => {
            onChange({ ...mark, name: event.target.value });
          }}
        />
      ) : (
        <DrawingPad
          drawing={mark.drawing}
          error={error}
          onChange={(drawing) => {
            onChange({ ...mark, drawing });
          }}
        />
      )}
      <p className="text-sm text-text-muted">{t('submittals.sign.markNote')}</p>
    </fieldset>
  );
}

function DrawingPad({
  drawing,
  error,
  onChange,
}: {
  readonly drawing: string | null;
  readonly error: string | undefined;
  readonly onChange: (drawing: string | null) => void;
}) {
  const { t } = useTranslation('document-control');
  const canvas = useRef<HTMLCanvasElement>(null);
  const isDrawing = useRef(false);
  const errorId = useId();

  // A drawing made before the dialog was last closed, or before a sign-in, is put back.
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context || drawing === null) return;
    const image = new Image();
    image.onload = () => {
      context.drawImage(image, 0, 0);
    };
    image.src = drawing;
    // Only when the pad appears: its own strokes are already on it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pointOf = (event: PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return [
      ((event.clientX - box.left) / box.width) * WIDTH,
      ((event.clientY - box.top) / box.height) * HEIGHT,
    ] as const;
  };
  const start = (event: PointerEvent<HTMLCanvasElement>) => {
    const context = event.currentTarget.getContext('2d');
    if (!context) return;
    isDrawing.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    // The ink is the text colour of the theme, light or dark.
    context.strokeStyle = getComputedStyle(event.currentTarget).color;
    context.lineWidth = 3;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    context.moveTo(...pointOf(event));
  };
  const move = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing.current) return;
    const context = event.currentTarget.getContext('2d');
    context?.lineTo(...pointOf(event));
    context?.stroke();
  };
  const end = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing.current) return;
    isDrawing.current = false;
    onChange(event.currentTarget.toDataURL('image/png'));
  };

  return (
    <div className="flex flex-col gap-2">
      <canvas
        ref={canvas}
        width={WIDTH}
        height={HEIGHT}
        role="img"
        aria-label={t('submittals.sign.pad')}
        aria-describedby={error ? errorId : undefined}
        className="h-auto w-full touch-none rounded-control border border-border bg-surface text-text"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      />
      <Button
        variant="secondary"
        size="sm"
        className="self-start"
        onClick={() => {
          canvas.current?.getContext('2d')?.clearRect(0, 0, WIDTH, HEIGHT);
          onChange(null);
        }}
      >
        {t('submittals.sign.clear')}
      </Button>
      <p id={errorId} aria-live="polite" className={error ? 'text-sm text-critical' : 'sr-only'}>
        {error}
      </p>
    </div>
  );
}
