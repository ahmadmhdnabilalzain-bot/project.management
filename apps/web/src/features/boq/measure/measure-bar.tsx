/** The tools on the sheet's own bar, and above the sheet what the tool in hand waits for. */
import { BOQ_MEASURE_KINDS } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/ui';
import { CommandError } from '../command-error';
import { isEnough, withoutLast } from './draft';
import type { Measure } from './use-measure';

export function MeasureTools({ measure }: { readonly measure: Measure }) {
  const { t } = useTranslation('boq');
  if (!measure.mayMeasure || measure.draft) return null;
  const hasScale = measure.data?.scale != null;
  return (
    <>
      <Button
        variant={hasScale ? 'secondary' : 'primary'}
        size="sm"
        onClick={() => {
          measure.start('scale');
        }}
      >
        {t(hasScale ? 'measure.correctScale' : 'measure.setScale')}
      </Button>
      {BOQ_MEASURE_KINDS.map((kind) => (
        <Button
          key={kind}
          variant="secondary"
          size="sm"
          // A count needs no scale.
          disabled={!hasScale && kind !== 'count'}
          onClick={() => {
            measure.start(kind);
          }}
        >
          {t(`measure.tool.${kind}`)}
        </Button>
      ))}
    </>
  );
}

const STRIP = 'flex flex-wrap items-center gap-2 border-b border-divider bg-surface-2 p-3';

export function MeasureBar({ measure }: { readonly measure: Measure }) {
  const { t } = useTranslation('boq');
  const { draft, data, change, asking } = measure;
  // A dialog that is open says what went wrong itself.
  const failure = asking === undefined && change.error !== null ? change.error : null;
  return (
    <>
      {draft && (
        <div className={STRIP}>
          <p role="status" className="min-w-0 flex-1 basis-60">
            {t(`measure.drawing.${draft.tool}`, { count: draft.points.length })}
          </p>
          {draft.tool === 'scale' && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                measure.setAsking({ kind: 'scale' });
              }}
            >
              {t('measure.printedScale')}
            </Button>
          )}
          <Button size="sm" disabled={!isEnough(draft)} onClick={measure.finish}>
            {t('measure.finish')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={draft.points.length === 0}
            onClick={() => {
              measure.setDraft(withoutLast(draft));
            }}
          >
            {t('measure.undo')}
          </Button>
          <Button variant="secondary" size="sm" onClick={measure.cancel}>
            {t('form.cancel')}
          </Button>
        </div>
      )}
      {data?.isSuperseded && (
        <p role="alert" className={STRIP}>
          {t('measure.superseded')}
        </p>
      )}
      {data?.size === null && (
        <p role="status" className={STRIP}>
          {t('measure.notReady')}
        </p>
      )}
      {failure !== null && <CommandError error={failure} />}
    </>
  );
}
