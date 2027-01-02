/** The real distance between the two points, or the scale printed on the sheet. */
import { putBoqScaleSchema } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextField } from '../../../components/ui';
import { FormDialog } from '../form-dialog';
import type { Measure } from './use-measure';

const MM_PER_METRE = 1000;
const round = (value: number) => Math.round(value * 100) / 100;

export function ScaleDialog({ measure }: { readonly measure: Measure }) {
  const { t } = useTranslation('boq');
  const { draft, page, data, change } = measure;
  const [from, to] = draft?.points ?? [];
  const byPoints = from !== undefined && to !== undefined;
  const [typed, setTyped] = useState('');
  const [isBad, setBad] = useState(false);

  const save = () => {
    const value = Number(typed);
    const read = putBoqScaleSchema.safeParse(
      byPoints
        ? {
            page,
            method: 'points',
            points: [from, to],
            distanceMm: round(value * MM_PER_METRE),
          }
        : { page, method: 'ratio', ratio: value },
    );
    setBad(!read.success);
    if (!read.success) return;
    const version = data?.scale?.rowVersion;
    change.mutate(
      {
        kind: 'scale',
        body: read.data,
        ...(version === undefined ? {} : { ifMatch: version }),
      },
      { onSuccess: measure.done },
    );
  };

  return (
    <FormDialog
      title={t('measure.scaleTitle')}
      submitLabel={t('form.save')}
      onClose={measure.cancel}
      isSaving={change.isPending}
      error={change.error}
      onSubmit={save}
    >
      <TextField
        label={t(byPoints ? 'measure.distance' : 'measure.ratio')}
        required
        inputMode="decimal"
        value={typed}
        error={isBad ? t('measure.badNumber') : undefined}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
    </FormDialog>
  );
}
