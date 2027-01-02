import type { RequirementRevision, RequirementSystem } from '@pm/contracts';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  buttonStyles,
  Card,
  ErrorState,
  Heading,
  PageHeader,
  SECTION_HEADING_LEVEL,
  Select,
  Skeleton,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../submittals/command-error';
import { DRAFT_PATH, REGISTER_PATH, SYSTEM_PATH } from './paths';
import { REQUIREMENT_PERMISSIONS } from './permissions';
import { useDrafts, useRevision, useSaveDraft, useSystems } from './queries';
import { useCriterion, usePick } from './requirement-text';

/** One issued revision of a system: what an offer must meet, and what changed. */
export function RevisionPage() {
  const { t } = useTranslation('document-control');
  const { systemId = '' }: { systemId?: string } = useParams({ strict: false });
  const search: { rev?: unknown } = useSearch({ strict: false });
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const systems = useSystems(user, projectId);
  const system = systems.data?.data.find((row) => row.id === systemId);
  const asked = Number(search.rev);
  const revisionNo =
    system && Number.isInteger(asked) && asked >= 1 && asked <= system.latestRevisionNo
      ? asked
      : system?.latestRevisionNo;
  const revision = useRevision(user, projectId, systemId, revisionNo);
  useDocumentTitle(system?.systemCode ?? t('requirements.title'));

  const error = systems.error ?? revision.error;
  if (error) return <ErrorState error={error} />;
  if (systems.data && system === undefined) {
    return <ErrorState title={t('requirements.notFound')} />;
  }
  if (system === undefined || revision.data === undefined) return <Skeleton />;
  return <Revision projectId={projectId} system={system} revision={revision.data} />;
}

function Revision({
  projectId,
  system,
  revision,
}: {
  readonly projectId: string;
  readonly system: RequirementSystem;
  readonly revision: RequirementRevision;
}) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const pick = usePick();
  const criterion = useCriterion();
  const navigate = useNavigate();
  const { body, difference } = revision;

  const changed = (list: 'clauses' | 'makers', name: string) =>
    difference?.[list].added.includes(name) ? (
      <Badge tone="info">{t('requirements.change.added')}</Badge>
    ) : difference?.[list].changed.includes(name) ? (
      <Badge tone="warning">{t('requirements.change.changed')}</Badge>
    ) : null;
  const removed = [
    ...(difference?.clauses.removed.map((number) =>
      t('requirements.change.clauseRemoved', { number }),
    ) ?? []),
    ...(difference?.makers.removed.map((name) => t('requirements.change.makerRemoved', { name })) ??
      []),
    ...(difference?.certificates ? [t('requirements.change.certificates')] : []),
    ...(difference?.orEqual ? [t('requirements.change.orEqual')] : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={pick({ en: revision.nameEn, ar: revision.nameAr })}
        subtitle={
          <p className="text-text-muted">
            <bdi>{revision.systemCode}</bdi>
            {' · '}
            {t('requirements.revisionOn', {
              number: format.number(revision.revisionNo),
              date: format.date(new Date(revision.issuedAt)),
            })}
          </p>
        }
        breadcrumbs={[
          { label: t('requirements.title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: revision.systemCode },
        ]}
        actions={<ChangeAction projectId={projectId} system={system} />}
      />
      {system.latestRevisionNo > 1 && (
        <Select
          label={t('requirements.column.revision')}
          options={Array.from({ length: system.latestRevisionNo }, (_, index) => {
            const number = system.latestRevisionNo - index;
            return { value: String(number), label: format.number(number) };
          })}
          value={String(revision.revisionNo)}
          onChange={(event) => {
            void navigate({
              to: SYSTEM_PATH,
              params: { projectId, systemId: system.id },
              search: { rev: Number(event.target.value) },
            });
          }}
        />
      )}
      {revision.reason !== null && (
        <p>
          <span className="font-medium">{t('requirements.issue.reason')}: </span>
          <bdi>{revision.reason}</bdi>
        </p>
      )}
      {removed.length > 0 && (
        <ul className="list-disc ps-5">
          {removed.map((line) => (
            <li key={line}>
              <bdi>{line}</bdi>
            </li>
          ))}
        </ul>
      )}
      <section className="flex flex-col gap-3">
        <Heading level={SECTION_HEADING_LEVEL}>{t('requirements.clauses')}</Heading>
        <ul className="flex flex-col gap-2">
          {body.clauses.map((clause) => (
            <li key={clause.clause}>
              <Card>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">
                    <bdi>{clause.clause}</bdi>
                  </span>
                  {!clause.mandatory && (
                    <Badge tone="neutral">{t('requirements.clause.optional')}</Badge>
                  )}
                  {changed('clauses', clause.clause)}
                </div>
                <p dir="auto">{pick(clause.text)}</p>
                <p className="text-text-muted">
                  <bdi>{criterion(clause)}</bdi>
                </p>
              </Card>
            </li>
          ))}
        </ul>
      </section>
      <section className="flex flex-col gap-3">
        <Heading level={SECTION_HEADING_LEVEL}>{t('requirements.makers')}</Heading>
        {body.orEqual && <p>{t('requirements.orEqual')}</p>}
        <ul className="flex flex-col gap-2">
          {body.makers.map((maker) => (
            <li key={maker.name} className="flex flex-wrap items-center gap-2">
              <span className="font-medium">
                <bdi>{maker.name}</bdi>
              </span>
              {[maker.origin, maker.note].map(
                (more) =>
                  more !== null && (
                    <span key={more} className="text-text-muted">
                      <bdi>{more}</bdi>
                    </span>
                  ),
              )}
              {changed('makers', maker.name)}
            </li>
          ))}
        </ul>
      </section>
      {body.certificates.length > 0 && (
        <section className="flex flex-col gap-3">
          <Heading level={SECTION_HEADING_LEVEL}>{t('requirements.certificates')}</Heading>
          <ul className="list-disc ps-5">
            {body.certificates.map((certificate, index) => (
              <li key={index}>
                <bdi>{pick(certificate.label)}</bdi>
                {' — '}
                {t(`requirements.certificate.${certificate.kind}`)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * A change starts a draft from the latest revision, or opens the draft already started. A draft
 * of another company is not seen here; the server refuses to issue it over this one.
 */
function ChangeAction({
  projectId,
  system,
}: {
  readonly projectId: string;
  readonly system: RequirementSystem;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const mayManage = useCan()(REQUIREMENT_PERMISSIONS.manage);
  const drafts = useDrafts(user, projectId, mayManage);
  const latest = useRevision(user, projectId, system.id, system.latestRevisionNo);
  const save = useSaveDraft(user, projectId);
  const navigate = useNavigate();
  const { systemCode } = system;

  if (!mayManage || drafts.data === undefined) return null;
  if (drafts.data.data.some((draft) => draft.systemCode === systemCode)) {
    return (
      <Link
        to={DRAFT_PATH}
        params={{ projectId, systemCode }}
        className={buttonStyles('secondary')}
      >
        {t('requirements.openDraft')}
      </Link>
    );
  }
  return (
    <>
      {save.error && <CommandError error={save.error} />}
      <Button
        variant="secondary"
        isLoading={save.isPending}
        disabled={latest.data === undefined}
        onClick={() => {
          if (latest.data === undefined) return;
          const { nameEn, nameAr, body } = latest.data;
          const { disciplineCode, specSectionId } = system;
          save.mutate(
            { systemCode, body: { nameEn, nameAr, disciplineCode, specSectionId, body } },
            {
              onSuccess: () => {
                void navigate({ to: DRAFT_PATH, params: { projectId, systemCode } });
              },
            },
          );
        }}
      >
        {t('requirements.change.start')}
      </Button>
    </>
  );
}
