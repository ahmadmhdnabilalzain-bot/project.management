import { POINT_LIMITS, type Point } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, TextArea } from '../../../components/ui';
import type { Points } from './queries';
import { useTyped } from './typed';

/** Close or reopen an answered point; private until the decision. */
export function VerdictControls({
  point,
  points,
}: {
  readonly point: Point;
  readonly points: Points;
}) {
  const { t } = useTranslation('document-control');
  const words = useTyped(`reopen:${point.pointId}`, point.draftVerdict?.note ?? '');
  const [isReopening, setReopening] = useState(words.isKept);
  const [isMissing, setMissing] = useState(false);
  const draft = point.draftVerdict;
  const isSaving = points.judge.isPending || points.unjudge.isPending;
  const save = (verdict: 'close' | 'reopen', note: string | null) => {
    points.judge.mutate(
      { pointId: point.pointId, body: { verdict, note }, rowVersion: draft?.rowVersion },
      {
        onSuccess: () => {
          words.forget();
          setReopening(false);
        },
      },
    );
  };

  if (isReopening) {
    return (
      <div className="flex flex-col gap-2">
        <TextArea
          label={t('points.whyReopen')}
          value={words.value}
          maxLength={POINT_LIMITS.textLength}
          error={isMissing && words.value.trim() === '' ? t('points.wordsNeeded') : undefined}
          onChange={(event) => {
            words.write(event.target.value);
          }}
        />
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={isSaving}
            onClick={() => {
              const note = words.value.trim();
              if (note === '') setMissing(true);
              else save('reopen', note);
            }}
          >
            {t('points.reopen')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              words.forget();
              setReopening(false);
            }}
          >
            {t('points.cancel')}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      {draft && (
        <p className="text-sm font-medium">
          {t(`points.draft.${draft.verdict}`)}
          {draft.note && <bdi className="block font-normal">{draft.note}</bdi>}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {draft?.verdict !== 'close' && (
          <Button
            size="sm"
            variant="secondary"
            disabled={isSaving}
            onClick={() => {
              save('close', null);
            }}
          >
            {t('points.close')}
          </Button>
        )}
        {draft?.verdict !== 'reopen' && (
          <Button
            size="sm"
            variant="secondary"
            disabled={isSaving}
            onClick={() => {
              setReopening(true);
            }}
          >
            {t('points.reopen')}
          </Button>
        )}
        {draft && (
          <Button
            size="sm"
            variant="ghost"
            disabled={isSaving}
            onClick={() => {
              points.unjudge.mutate({ pointId: point.pointId, rowVersion: draft.rowVersion });
            }}
          >
            {t('points.takeBack')}
          </Button>
        )}
      </div>
    </div>
  );
}
