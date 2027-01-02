import type { NcrDetail } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';

interface Moment {
  readonly at: string;
  readonly key:
    'issued' | 'proposed' | 'accepted' | 'rejected' | 'rectified' | 'closed' | 'verified';
  readonly note?: string | null | undefined;
}

/** What happened to the report, oldest first, from the times it keeps. */
export function momentsOf(ncr: NcrDetail): readonly Moment[] {
  const moments: Moment[] = [];
  const add = (at: string | null, key: Moment['key'], note?: string | null) => {
    if (at) moments.push({ at, key, note });
  };
  add(ncr.issuedAt, 'issued');
  for (const round of ncr.responses) {
    add(round.submittedAt, 'proposed', round.capaRef);
    if (round.decision) add(round.decidedAt, round.decision, round.decisionComment);
  }
  add(ncr.rectifiedAt, 'rectified', ncr.rectificationNote);
  add(ncr.closedAt, 'closed');
  add(ncr.effectivenessCheckedAt, 'verified', ncr.effectivenessNote);
  return moments.sort((a, b) => a.at.localeCompare(b.at));
}

export function NcrTimeline({ ncr }: { readonly ncr: NcrDetail }) {
  const { t } = useTranslation('defects');
  const format = useFormatters();
  const moments = momentsOf(ncr);
  if (moments.length === 0) return null;
  return (
    <Card title={t('history.title')}>
      <ol className="flex flex-col gap-2">
        {moments.map((moment) => (
          <li key={`${moment.at}-${moment.key}`}>
            <div className="flex flex-wrap justify-between gap-2">
              <span>{t(`timeline.${moment.key}`)}</span>
              <span className="text-sm text-text-muted">
                {format.dateTime(new Date(moment.at))}
              </span>
            </div>
            {moment.note && (
              <p className="text-sm break-words text-text-muted">
                <bdi>{moment.note}</bdi>
              </p>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}
