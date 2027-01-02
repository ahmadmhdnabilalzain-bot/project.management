import type { SearchHit, SearchKind, SearchResponse } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../i18n/use-formatters';
import { useLanguage } from '../../i18n/use-language';

type Group = SearchResponse['groups'][number];

/** The page of each kind of record, and the name its route gives the record's id. */
const RECORDS: Readonly<Record<SearchKind, { readonly to: string; readonly param: string }>> = {
  drawing: { to: '/projects/$projectId/document-control/drawings/$drawingId', param: 'drawingId' },
  submittal: {
    to: '/projects/$projectId/document-control/submittals/$submittalId',
    param: 'submittalId',
  },
  rfi: { to: '/projects/$projectId/document-control/rfis/$rfiId', param: 'rfiId' },
  inspection: {
    to: '/projects/$projectId/quality/inspections/$inspectionId',
    param: 'inspectionId',
  },
  blocker: { to: '/projects/$projectId/blockers/$blockerId', param: 'blockerId' },
};

/**
 * The results of one kind, under a heading that names it: first the records that hold every word,
 * which the count is of, then those that hold only some.
 */
export function ResultGroup({
  group,
  projectId,
  isOnlyKind,
}: {
  readonly group: Group;
  readonly projectId: string;
  readonly isOnlyKind: boolean;
}) {
  const { t } = useTranslation('search');
  const heading = useId();
  const whole = group.items.filter((hit) => !hit.partial);
  const partly = group.items.filter((hit) => hit.partial);
  const more = group.total > whole.length;
  const list = (hits: readonly SearchHit[]) => (
    <ul className="divide-y divide-divider border-y border-divider">
      {hits.map((hit) => (
        <li key={hit.id}>
          <Result hit={hit} kind={group.kind} projectId={projectId} />
        </li>
      ))}
    </ul>
  );
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-2">
      <h2 id={heading} className="text-lg">
        {t(`kind.${group.kind}`)}
        {group.total > 0 && (
          <>
            {' '}
            <span className="text-text-muted">({group.total})</span>
          </>
        )}
      </h2>
      {whole.length > 0 && list(whole)}
      {more &&
        (isOnlyKind ? (
          <p className="text-sm text-text-muted">{t('firstShown', { count: whole.length })}</p>
        ) : (
          <Link
            to="."
            search={(before: object) => ({ ...before, kind: group.kind })}
            className="inline-flex min-h-11 items-center self-start font-medium text-accent-text underline-offset-4 hover:underline"
          >
            {t('showAll', { count: group.total })}
          </Link>
        ))}
      {partly.length > 0 && (
        <>
          <h3 className="text-sm text-text-muted">{t('partly')}</h3>
          {list(partly)}
        </>
      )}
    </section>
  );
}

function Result({
  hit,
  kind,
  projectId,
}: {
  readonly hit: SearchHit;
  readonly kind: SearchKind;
  readonly projectId: string;
}) {
  const { t } = useTranslation('search');
  const format = useFormatters();
  const isArabic = useLanguage() === 'ar';
  const title = (isArabic ? (hit.titleAr ?? hit.titleEn) : (hit.titleEn ?? hit.titleAr)) ?? '';
  const record = RECORDS[kind];
  return (
    <div className="flex flex-col gap-1 py-2 wrap-anywhere">
      <Link
        to={record.to}
        params={{ projectId, [record.param]: hit.id }}
        className="flex min-h-11 flex-wrap items-center gap-x-3 underline-offset-4 hover:underline"
      >
        <span className="font-medium text-accent-text">
          {hit.ref === null ? t('noRef') : <bdi>{hit.ref}</bdi>}
        </span>
        <bdi>{title}</bdi>
      </Link>
      {/* Isolated, so the words run their own way and the line stays under its record. */}
      {hit.snippet && (
        <p className="text-sm text-text-muted">
          <bdi>
            {hit.snippet.map((part, index) =>
              part.match ? (
                <mark key={index} className="rounded-sm bg-attention-tint px-0.5 text-text">
                  {part.text}
                </mark>
              ) : (
                <span key={index}>{part.text}</span>
              ),
            )}
          </bdi>
        </p>
      )}
      <p className="text-sm text-text-muted">
        {t('updated', { when: format.date(new Date(hit.updatedAt)) })}
      </p>
    </div>
  );
}
