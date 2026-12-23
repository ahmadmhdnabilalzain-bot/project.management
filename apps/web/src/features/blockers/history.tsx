import type { BlockerDetail, BlockerDirectory } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../i18n/use-formatters';
import { useNames } from './names';

/** The life of a blocker, oldest first. Each row names a company, never a person. */
export function History({
  blocker,
  directory,
}: {
  readonly blocker: BlockerDetail;
  readonly directory: BlockerDirectory | undefined;
}) {
  const { t } = useTranslation('blockers');
  const format = useFormatters();
  const names = useNames(directory);
  return (
    <ol className="flex flex-col">
      {blocker.history.map((row, index) => (
        <li
          key={`${row.at}-${row.kind}-${String(index)}`}
          className="relative border-s border-divider-strong py-2 ps-5"
        >
          <span
            aria-hidden="true"
            className="absolute start-0 top-4 size-2 -translate-x-1/2 rounded-full bg-ink rtl:translate-x-1/2"
          />
          <p className="font-medium">
            {t(`history.${row.kind}`)}
            {row.byOrgId !== null && (
              <span className="font-normal text-text-muted">
                {' '}
                <bdi>{t('history.by', { company: names.company(row.byOrgId) })}</bdi>
              </span>
            )}
          </p>
          <p className="text-sm text-text-muted">{format.dateTime(new Date(row.at))}</p>
          {row.clearDateAfter !== null && row.clearDateAfter !== row.clearDateBefore && (
            <p className="text-sm">
              {t('history.promised', { date: format.date(new Date(row.clearDateAfter)) })}
            </p>
          )}
          {row.blockingOrgBefore !== null && row.blockingOrgAfter !== null && (
            <p className="text-sm">
              <bdi>
                {t('history.moved', {
                  from: names.company(row.blockingOrgBefore),
                  to: names.company(row.blockingOrgAfter),
                })}
              </bdi>
            </p>
          )}
          {row.note !== null && (
            <p dir="auto" className="whitespace-pre-line">
              {row.note}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}
