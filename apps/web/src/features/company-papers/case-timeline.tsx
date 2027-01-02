import type { ProCaseDetailResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Heading } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useTypeWords } from './words';

const EVENTS = [
  'created',
  'item_added',
  'status_changed',
  'assigned',
  'renewal_added',
  'paper_removed',
] as const;

/** What happened to the case, oldest first. */
export function CaseTimeline({ found }: { readonly found: ProCaseDetailResponse }) {
  const { t } = useTranslation('company-papers');
  const format = useFormatters();
  const words = useTypeWords();
  return (
    <section className="flex flex-col gap-2">
      <Heading level={2}>{t('cases.timeline')}</Heading>
      <ol aria-label={t('cases.timeline')} className="flex flex-col divide-y divide-divider">
        {found.timeline.map((line) => {
          const kind = EVENTS.find((each) => each === line.kind);
          return (
            <li key={`${line.createdAt}-${line.kind}`} className="flex flex-col gap-1 py-2">
              <span className="font-medium">
                {kind === undefined
                  ? line.kind
                  : t(`cases.events.${kind}`, {
                      status: line.toStatus === null ? '' : t(`cases.status.${line.toStatus}`),
                    })}
              </span>
              {line.paper !== null && <span>{words.named(line.paper)}</span>}
              <span className="text-xs text-text-muted">
                <bdi>{line.actorName}</bdi> · {format.date(new Date(line.createdAt))}
              </span>
              {line.note !== null && (
                // The span keeps the side of the page; the note keeps its own direction.
                <span className="break-words">
                  <bdi>{line.note}</bdi>
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
