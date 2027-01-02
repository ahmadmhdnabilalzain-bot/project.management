import type { ProgressNodePage } from '@pm/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  type DataTableColumn,
} from '../../components/ui';
import type { ProjectScope } from '../../api/query-keys';
import { BAND_TONE } from './band';
import { useProgressFormat, written } from './format';
import { useProgressNodes } from './queries';

type Node = ProgressNodePage['data'][number];

/** The work tree, one level at a time: a package opens to what it is made of. */
export function Nodes({
  user,
  projectId,
}: {
  readonly user: ProjectScope;
  readonly projectId: string;
}) {
  const { t, i18n } = useTranslation('progress');
  const format = useProgressFormat();
  const isArabic = i18n.resolvedLanguage === 'ar';
  const [trail, setTrail] = useState<readonly Node[]>([]);
  const parent = trail.at(-1) ?? null;
  const list = useProgressNodes(user, projectId, parent?.wbsNodeId ?? null);
  const rows = list.data?.pages.flatMap((page) => page.data) ?? [];
  // Opening or closing a package removes the button that did it: the focus goes to the list.
  const section = useRef<HTMLElement>(null);
  const moved = useRef(false);
  const show = (next: readonly Node[]) => {
    moved.current = true;
    setTrail(next);
  };
  useEffect(() => {
    if (moved.current) section.current?.focus();
  }, [trail]);

  const share = (key: 'weightBp' | 'certifiedBp' | 'claimedBp' | 'plannedBp', header: string) => ({
    key,
    header,
    align: 'end' as const,
    cell: (node: Node) => {
      const value = node[key];
      return (
        <span className="tabular-nums">
          {value === null ? t('noValue') : format.percent(value)}
        </span>
      );
    },
  });
  const columns: readonly DataTableColumn<Node>[] = [
    {
      key: 'name',
      header: t('table.package'),
      cell: (node) => {
        const name = written(node, isArabic);
        const label = (
          <>
            <span className="text-text-muted">{node.code}</span>{' '}
            <bdi lang={name.lang}>{name.text}</bdi>
          </>
        );
        return node.hasChildren ? (
          <button
            type="button"
            className="min-h-6 text-start underline underline-offset-2"
            onClick={() => {
              show([...trail, node]);
            }}
          >
            {label}
          </button>
        ) : (
          <span>{label}</span>
        );
      },
    },
    share('weightBp', t('table.weight')),
    share('certifiedBp', t('figure.certified')),
    share('claimedBp', t('figure.claimed')),
    share('plannedBp', t('figure.planned')),
    {
      key: 'band',
      header: t('table.band'),
      cell: (node) =>
        node.band ? (
          <Badge tone={BAND_TONE[node.band]}>{t(`band.${node.band}`)}</Badge>
        ) : (
          t('noValue')
        ),
    },
  ];

  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-label={parent ? written(parent, isArabic).text : t('table.all')}
    >
      {parent && (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              show([]);
            }}
          >
            {t('table.all')}
          </Button>
          {trail.length > 1 && (
            <Button
              variant="secondary"
              onClick={() => {
                show(trail.slice(0, -1));
              }}
            >
              {t('table.up')}
            </Button>
          )}
          <span className="font-medium">
            <bdi lang={written(parent, isArabic).lang}>{written(parent, isArabic).text}</bdi>
          </span>
        </div>
      )}
      {list.error && !list.data ? (
        <ErrorState
          title={t('table.failed')}
          error={list.error}
          onRetry={() => void list.refetch()}
        />
      ) : (
        <DataTable
          caption={t('table.caption')}
          columns={columns}
          rows={rows}
          getRowId={(node) => node.wbsNodeId}
          isLoading={list.isPending}
          emptyState={<EmptyState title={t('table.empty')} headingLevel={3} />}
          footer={
            list.hasNextPage && (
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  variant="secondary"
                  isLoading={list.isFetchingNextPage}
                  onClick={() => void list.fetchNextPage()}
                >
                  {t('table.more')}
                </Button>
                {list.isFetchNextPageError && (
                  <p role="alert" className="text-critical">
                    {t('table.moreFailed')}
                  </p>
                )}
              </div>
            )
          }
        />
      )}
    </section>
  );
}
