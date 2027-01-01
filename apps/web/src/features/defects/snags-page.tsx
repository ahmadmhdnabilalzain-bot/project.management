import { SNAG_STATUSES, type SnagStatus } from '@pm/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useNames } from '../quality/names';
import { NodePath } from '../quality/node-path';
import { BurndownCard } from './burndown-card';
import { RoundDialog } from './round-dialog';
import { SnagDialog } from './snag-dialog';
import {
  useCreateSnag,
  useCreateSnagRound,
  useSnagChoices,
  useSnagList,
  useSnagRounds,
} from './snag-queries';
import { SNAG_TONE } from './snag-tone';

export const SNAG_PATH = '/projects/$projectId/snags/$snagId';

/** The snags the caller's company may see, by round and state. */
export function SnagsPage() {
  const { t } = useTranslation('defects');
  useDocumentTitle(t('snags.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const navigate = useNavigate();
  const format = useFormatters();
  const { name } = useNames();
  const [status, setStatus] = useState<SnagStatus>();
  const [roundId, setRound] = useState<string>();
  const [asking, setAsking] = useState<'snag' | 'round'>();
  const list = useSnagList(user, projectId, { status, snagListId: roundId });
  const rounds = useSnagRounds(user, projectId);
  const choices = useSnagChoices(user, projectId);
  const create = useCreateSnag(user, projectId);
  const createRound = useCreateSnagRound(user, projectId);
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const roundOptions = (rounds.data?.items ?? []).map((round) => ({
    value: round.id,
    label: name(round),
  }));
  const isFiltered = status !== undefined || roundId !== undefined;
  const close = () => {
    setAsking(undefined);
  };

  return (
    <>
      <PageHeader
        title={t('snags.title')}
        description={t('snags.description')}
        actions={
          choices.data?.canLog && (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  createRound.reset();
                  setAsking('round');
                }}
              >
                {t('round.new')}
              </Button>
              {roundOptions.length > 0 && (
                <Button
                  onClick={() => {
                    create.reset();
                    setAsking('snag');
                  }}
                >
                  {t('snag.new')}
                </Button>
              )}
            </>
          )
        }
      />
      <div className="mb-4 flex flex-wrap gap-3">
        <Select
          className="w-full max-w-72"
          label={t('snag.round')}
          value={roundId ?? ''}
          placeholder={t('snags.allRounds')}
          options={roundOptions}
          onChange={(event) => {
            setRound(event.target.value || undefined);
          }}
        />
        <Select
          className="w-full max-w-72"
          label={t('snag.status')}
          value={status ?? ''}
          placeholder={t('snags.allStatuses')}
          options={SNAG_STATUSES.map((value) => ({ value, label: t(`snag.state.${value}`) }))}
          onChange={(event) => {
            setStatus(SNAG_STATUSES.find((value) => value === event.target.value));
          }}
        />
      </div>
      {roundId && <BurndownCard projectId={projectId} snagListId={roundId} />}
      {list.isPending && <Skeleton />}
      {list.error && !list.data && (
        <ErrorState
          title={t('snags.loadFailed')}
          error={list.error}
          onRetry={() => void list.refetch()}
          headingLevel={2}
        />
      )}
      {list.data && rows.length === 0 && (
        <EmptyState
          headingLevel={2}
          title={t(isFiltered ? 'snags.noMatch' : 'snags.emptyTitle')}
          {...(isFiltered ? {} : { description: t('snags.emptyBody') })}
        />
      )}
      {rows.length > 0 && (
        <ul
          aria-label={t('snags.title')}
          className="rounded-card border border-card-line bg-surface"
        >
          {rows.map((row) => (
            <li
              key={row.id}
              className="grid gap-x-4 gap-y-1 border-b border-divider p-3 last:border-b-0 lg:grid-cols-[13rem_1fr_13rem]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 lg:flex-col lg:items-start">
                <Link
                  to={SNAG_PATH}
                  params={{ projectId, snagId: row.id }}
                  className="inline-flex min-h-11 items-center font-medium text-accent-text underline"
                >
                  <bdi>{row.ref}</bdi>
                </Link>
                <Badge tone={SNAG_TONE[row.status]}>{t(`snag.state.${row.status}`)}</Badge>
              </div>
              <div className="min-w-0">
                <p className="break-words">
                  <bdi>{row.title}</bdi>
                </p>
                <p className="text-sm break-words text-text-muted">
                  <NodePath node={row.location} />
                </p>
              </div>
              <div className="text-sm text-text-muted">
                <p>
                  {row.assignedName ? <bdi>{name(row.assignedName)}</bdi> : t('snag.unassigned')}
                </p>
                {row.dueOn && <p>{t('snag.dueOn', { date: format.date(new Date(row.dueOn)) })}</p>}
                {row.criticality === 'critical' && (
                  <p className="font-medium text-critical">{t('snag.criticalMark')}</p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <Button
          className="mt-3"
          variant="secondary"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t('snags.more')}
        </Button>
      )}
      {asking === 'snag' && choices.data && (
        <SnagDialog
          choices={choices.data}
          rounds={roundOptions}
          initialRoundId={roundId}
          isBusy={create.isPending}
          error={create.error}
          onClose={close}
          onSave={(body, snagListId) => {
            create.mutate(
              { ...body, snagListId },
              {
                onSuccess: (snagId) => {
                  close();
                  void navigate({ to: SNAG_PATH, params: { projectId, snagId } });
                },
              },
            );
          }}
        />
      )}
      {asking === 'round' && choices.data && (
        <RoundDialog
          places={choices.data.locations}
          isBusy={createRound.isPending}
          error={createRound.error}
          onClose={close}
          onSave={(body) => {
            createRound.mutate(body, {
              onSuccess: (id) => {
                close();
                setRound(id);
              },
            });
          }}
        />
      )}
    </>
  );
}
