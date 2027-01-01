import type {
  EmergencyEntryView,
  EmergencyExternalView,
  EmergencyKind,
  EmergencyPlanView,
} from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, Heading } from '../../components/ui';
import type { Asked } from './asked';
import { lineName, written } from './words';

interface Props {
  readonly kind: EmergencyKind;
  readonly view: EmergencyPlanView;
  readonly isArabic: boolean;
  readonly isSaving: boolean;
  readonly onAsk: (asked: Asked) => void;
  readonly onMove: (entryIds: string[]) => void;
}

/** Who to call for one kind of emergency, the first first. */
export function EmergencyList({ kind, view, isArabic, isSaving, onAsk, onMove }: Props) {
  const { t } = useTranslation('emergency');
  const entries = view.entries.filter((entry) => entry.emergencyKind === kind);
  const ids = entries.map((entry) => entry.id);
  const move = (from: number, by: -1 | 1) => {
    const next = [...ids];
    const [taken] = next.splice(from, 1);
    next.splice(from + by, 0, taken ?? '');
    onMove(next);
  };
  return (
    <Card className="flex flex-col gap-3">
      <Heading level={2} id={`emergency-${kind}`}>
        {t(`kind.${kind}`)}
      </Heading>
      {entries.length === 0 ? (
        <p className="text-sm text-text-muted">{t('noLines')}</p>
      ) : (
        <ol aria-labelledby={`emergency-${kind}`} className="flex flex-col divide-y divide-divider">
          {entries.map((entry, index) => (
            <li key={entry.id} className="flex gap-3 py-3 first:pt-0 last:pb-0">
              <span aria-hidden="true" className="w-5 shrink-0 text-lg font-semibold tabular-nums">
                {index + 1}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <Line entry={entry} externals={view.externals} isArabic={isArabic} />
                {view.mayEdit && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={isSaving || index === 0}
                      onClick={() => {
                        move(index, -1);
                      }}
                    >
                      {t('moveUp')}
                      <span className="sr-only"> · {index + 1}</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={isSaving || index === entries.length - 1}
                      onClick={() => {
                        move(index, 1);
                      }}
                    >
                      {t('moveDown')}
                      <span className="sr-only"> · {index + 1}</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        onAsk({ kind: 'line', emergencyKind: kind, entry });
                      }}
                    >
                      {t('edit')}
                      <span className="sr-only"> · {index + 1}</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        onAsk({ kind: 'retireLine', entryId: entry.id });
                      }}
                    >
                      {t('remove')}
                      <span className="sr-only"> · {index + 1}</span>
                    </Button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
      {view.mayEdit && (
        <Button
          variant="secondary"
          className="mt-auto self-start"
          onClick={() => {
            onAsk({ kind: 'line', emergencyKind: kind });
          }}
        >
          {t('addLine')}
          <span className="sr-only"> · {t(`kind.${kind}`)}</span>
        </Button>
      )}
    </Card>
  );
}

function Line({
  entry,
  externals,
  isArabic,
}: {
  readonly entry: EmergencyEntryView;
  readonly externals: readonly EmergencyExternalView[];
  readonly isArabic: boolean;
}) {
  const { t } = useTranslation('emergency');
  const label = written(isArabic, entry.labelEn, entry.labelAr);
  const name = lineName(entry, externals, isArabic);
  const instruction = written(isArabic, entry.instructionEn, entry.instructionAr);
  return (
    <>
      <p className="font-medium">
        <bdi lang={label.lang}>{label.text}</bdi>
      </p>
      {name !== null && name !== label.text && (
        <p className="text-sm text-text-muted">
          <bdi>{name}</bdi>
        </p>
      )}
      {entry.phone !== null && (
        <a
          className="inline-flex min-h-11 items-center self-start text-xl font-semibold tabular-nums underline"
          dir="ltr"
          href={`tel:${entry.phone}`}
        >
          {entry.phone}
        </a>
      )}
      {instruction.text && (
        <p className="text-sm">
          <bdi lang={instruction.lang}>{instruction.text}</bdi>
        </p>
      )}
      <p className="flex flex-wrap gap-x-3">
        {entry.status === 'suggested' && <Badge tone="info">{t('flag.suggested')}</Badge>}
        {entry.vacant && <Badge tone="danger">{t('flag.vacant')}</Badge>}
        {entry.verification === 'unverified' && (
          <Badge tone="warning">{t('flag.unverified')}</Badge>
        )}
        {entry.recheck && <Badge tone="warning">{t('flag.recheck')}</Badge>}
      </p>
    </>
  );
}
