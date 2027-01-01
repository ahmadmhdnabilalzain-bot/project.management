import {
  AUTHORITY_GATES,
  type AuthorityGateResult,
  type AuthorityRequirement,
} from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  buttonStyles,
  EmptyState,
  ErrorState,
  Heading,
  PageHeader,
  Skeleton,
} from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { useAuthorityCommand } from './commands';
import { STATE_TONE, useAuthorityNames } from './names';
import { REQUIREMENT_PATH, VISITS_PATH } from './paths';
import { useChoices, useGates, useRequirements } from './queries';

const GROUPS = [...AUTHORITY_GATES, null] as const;

/** What the authorities require, grouped by the stage gate each item holds. */
export function RegisterPage() {
  const { t } = useTranslation('authority');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const list = useRequirements(user, projectId);
  const gates = useGates(user, projectId);
  const choices = useChoices(user, projectId);
  const command = useAuthorityCommand(user, projectId);
  const rows = list.data?.items ?? [];
  const unassigned = rows.filter(
    (row) => row.obtainedByOrgId === null && row.applicability === 'applies',
  ).length;

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <Link to={VISITS_PATH} params={{ projectId }} className={buttonStyles('secondary')}>
              {t('visitsLink')}
            </Link>
            {list.data?.mayRefresh && (
              <Button
                disabled={command.isPending}
                onClick={() => {
                  command.mutate({ kind: 'refresh' });
                }}
              >
                {t('refresh')}
              </Button>
            )}
          </>
        }
      />
      <CommandError error={command.error} />
      {list.isPending && <Skeleton />}
      {list.error && !list.data && (
        <ErrorState
          title={t('loadFailed')}
          error={list.error}
          onRetry={() => void list.refetch()}
          headingLevel={2}
        />
      )}
      {list.data && rows.length === 0 && (
        <EmptyState headingLevel={2} title={t('emptyTitle')} description={t('emptyBody')} />
      )}
      {rows.length > 0 && (
        <>
          {gates.data && <GateSummary gates={gates.data.items} />}
          {unassigned > 0 && (
            <p className="mb-4 border-s-4 border-attention ps-3">
              {t('unassignedBanner', { count: unassigned })}
            </p>
          )}
          {GROUPS.map((gate) => {
            const inGate = rows.filter((row) => row.gate === gate);
            return inGate.length === 0 ? null : (
              <section key={gate ?? 'none'} className="mb-6">
                <Heading level={2} className="mb-2 text-lg">
                  {t(`gate.${gate ?? 'none'}`)}
                </Heading>
                <Rows rows={inGate} projectId={projectId} choices={choices.data} />
              </section>
            );
          })}
        </>
      )}
    </>
  );
}

function GateSummary({ gates }: { readonly gates: readonly AuthorityGateResult[] }) {
  const { t } = useTranslation('authority');
  return (
    <ul aria-label={t('gates')} className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {gates.map((gate) => (
        <li key={gate.gate} className="rounded-card border border-card-line bg-surface p-3">
          <p className="font-medium">{t(`gate.${gate.gate}`)}</p>
          <Badge tone={gate.state === 'open' ? 'success' : 'danger'}>
            {t(gate.state === 'open' ? 'gateOpen' : 'gateBlocked')}
          </Badge>
          <ul className="text-sm text-text-muted">
            {Object.entries(gate.counts)
              .filter(([, count]) => count > 0)
              .map(([kind, count]) => (
                <li key={kind}>{t(`count.${kind as keyof typeof gate.counts}`, { count })}</li>
              ))}
          </ul>
          {gate.coverage !== 'verified' && (
            <p className="mt-1 text-sm">{t(`coverage.${gate.coverage}`)}</p>
          )}
        </li>
      ))}
    </ul>
  );
}

function Rows({
  rows,
  projectId,
  choices,
}: {
  readonly rows: readonly AuthorityRequirement[];
  readonly projectId: string;
  readonly choices: Parameters<typeof useAuthorityNames>[0];
}) {
  const { t, i18n } = useTranslation('authority');
  const { company, authority } = useAuthorityNames(choices);
  const isArabic = i18n.resolvedLanguage === 'ar';
  return (
    <ul className="rounded-card border border-card-line bg-surface">
      {rows.map((row) => (
        <li
          key={row.id}
          className="grid gap-x-4 gap-y-1 border-b border-divider p-3 last:border-b-0 lg:grid-cols-[1fr_16rem_13rem]"
        >
          <div className="min-w-0">
            <Link
              to={REQUIREMENT_PATH}
              params={{ projectId, requirementId: row.id }}
              className="inline-flex min-h-11 items-center font-medium break-words text-accent-text underline"
            >
              <bdi>{(isArabic ? row.title.ar : null) ?? row.title.en}</bdi>
            </Link>
            <p className="text-sm text-text-muted">
              <bdi>{authority(row.authorityKey)}</bdi>
            </p>
          </div>
          <p className="text-sm text-text-muted">
            {t('obtainedBy')}:{' '}
            <bdi>{row.obtainedByOrgId ? company(row.obtainedByOrgId) : t('unassigned')}</bdi>
          </p>
          <div>
            <Badge tone={STATE_TONE[row.state]}>{t(`state.${row.state}`)}</Badge>
          </div>
        </li>
      ))}
    </ul>
  );
}
