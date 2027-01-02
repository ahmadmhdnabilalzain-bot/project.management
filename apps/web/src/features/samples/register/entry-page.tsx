import type { ApprovedSampleDetail } from '@pm/contracts';
import { Link, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../../api/errors';
import { Button, Card, ErrorState, Heading, PageHeader, Skeleton } from '../../../components/ui';
import { useFormatters } from '../../../i18n/use-formatters';
import { NotFoundPage } from '../../../routes/not-found-page';
import { useDocumentTitle } from '../../../shell/use-document-title';
import { useProjectId } from '../../../shell/use-project-id';
import { useSignedInUser } from '../../auth/session-context';
import { RECORD_PATH } from '../../submittals/register-queue';
import { useLocalName } from '../names';
import { CATEGORY_CODES } from '../sample-form';
import { CustodyCard } from './custody-card';
import { PlacesDialog } from './places-dialog';
import { useEntry } from './queries';
import { ENTRY_PATH } from './register-page';
import { Approval, Standing, useMaterialName, usePlacesText } from './standing';
import { WithdrawDialog } from './withdraw-dialog';

const REGISTER_PATH = '/projects/$projectId/samples';

/** One approved sample: what was approved, where it applies and where the sample is kept. */
export function EntryPage() {
  const projectId = useProjectId() ?? '';
  const { approvedSampleId = '' }: { approvedSampleId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useEntry(user, projectId, approvedSampleId);
  const { t } = useTranslation('document-control');

  if (data) return <Entry projectId={projectId} entry={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return (
      <ErrorState title={t('approved.errorTitle')} error={error} onRetry={() => void refetch()} />
    );
  }
  return <Skeleton />;
}

function Entry({
  projectId,
  entry,
}: {
  readonly projectId: string;
  readonly entry: ApprovedSampleDetail;
}) {
  const { t } = useTranslation('document-control');
  const materialName = useMaterialName();
  const title = materialName(entry.current) ?? entry.current.model;
  useDocumentTitle(title);
  // The entry as it was when the person was asked, so that trying again sends the same version.
  const [asking, setAsking] = useState<{ what: 'places' | 'withdraw'; of: ApprovedSampleDetail }>();
  const close = () => {
    setAsking(undefined);
  };
  const button = (what: 'places' | 'withdraw', action: 'edit' | 'withdraw') =>
    entry.actions.includes(action) && (
      <Button
        variant={what === 'withdraw' ? 'danger' : 'secondary'}
        onClick={() => {
          setAsking({ what, of: entry });
        }}
      >
        {t(`approved.action.${what}`)}
      </Button>
    );

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('approved.title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: entry.ref },
        ]}
        mark={<Standing status={entry.status} />}
        actions={
          <>
            {button('places', 'edit')}
            {button('withdraw', 'withdraw')}
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Approval version={entry.current} />
        {entry.canOpenSubmittal && (
          <Link
            to={RECORD_PATH}
            params={{ projectId, submittalId: entry.submittalId }}
            className="inline-flex min-h-11 items-center font-medium text-accent-text underline"
          >
            {t('approved.openSubmittal')}
          </Link>
        )}
      </div>
      <Ended projectId={projectId} entry={entry} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <Facts entry={entry} />
          <Versions entry={entry} />
        </div>
        <CustodyCard projectId={projectId} entry={entry} />
      </div>
      {asking?.what === 'places' && (
        <PlacesDialog projectId={projectId} entry={asking.of} onClose={close} />
      )}
      {asking?.what === 'withdraw' && (
        <WithdrawDialog projectId={projectId} entry={asking.of} onClose={close} />
      )}
    </>
  );
}

/** Why the approval no longer stands, and what took its place. */
function Ended({
  projectId,
  entry,
}: {
  readonly projectId: string;
  readonly entry: ApprovedSampleDetail;
}) {
  const { t } = useTranslation('document-control');
  const link = (label: string, other: ApprovedSampleDetail['replaces']) =>
    other && (
      <p>
        {label}{' '}
        <Link
          to={ENTRY_PATH}
          params={{ projectId, approvedSampleId: other.id }}
          className="inline-flex min-h-11 items-center font-medium text-accent-text underline"
        >
          <bdi>{other.ref}</bdi>
        </Link>
      </p>
    );
  return (
    <div className="mb-4">
      {link(t('approved.replacedBy'), entry.supersededBy)}
      {link(t('sample.term.replaces'), entry.replaces)}
      {entry.endedByRejection && <p>{t('approved.endedByRejection')}</p>}
      {entry.withdrawnReason !== null && (
        <p>
          {t('approved.withdrawnBecause')}
          {/* On its own line and in the page's direction; only the words typed are isolated. */}
          <span className="block">
            <bdi>{entry.withdrawnReason}</bdi>
          </span>
        </p>
      )}
    </div>
  );
}

function Facts({ entry }: { readonly entry: ApprovedSampleDetail }) {
  const { t } = useTranslation('document-control');
  const name = useLocalName();
  const places = usePlacesText();
  const format = useFormatters();
  const { current } = entry;
  const category = CATEGORY_CODES.find((code) => code === entry.categoryCode);
  const rows: readonly (readonly [string, string | null])[] = [
    [t('sample.field.manufacturer'), current.manufacturer],
    [t('sample.field.model'), current.model],
    [t('sample.field.colourFinish'), current.colourFinish],
    [t('sample.field.supplierName'), current.supplierName],
    [
      t('sample.term.countryOfOrigin'),
      current.countryOfOrigin && format.country(current.countryOfOrigin),
    ],
    [t('approved.specSection'), current.specSection],
    [
      t('sample.field.categoryCode'),
      category ? t(`sample.category.${category}`) : entry.categoryCode,
    ],
    [t('sample.field.systemCode'), t(`sample.system.${entry.systemCode}`)],
    [t('sample.field.responsibleOrganisationId'), name(entry.responsibleOrganisation)],
    [t('sample.field.usage'), places(entry)],
  ];
  return (
    <Card>
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
        {rows.map(
          ([term, value]) =>
            value !== null && (
              <div key={term} className="contents">
                <dt className="text-sm text-text-muted">{term}</dt>
                <dd className="break-words">
                  <bdi>{value}</bdi>
                </dd>
              </div>
            ),
        )}
      </dl>
    </Card>
  );
}

function Versions({ entry }: { readonly entry: ApprovedSampleDetail }) {
  const { t } = useTranslation('document-control');
  const name = useLocalName();
  const format = useFormatters();
  return (
    <Card>
      <Heading level={2} className="mb-3 text-lg">
        {t('approved.versions')}
      </Heading>
      <ol className="flex flex-col gap-2">
        {entry.versions.map((version) => (
          <li key={version.versionNo}>
            <span className="block font-medium">
              {t('approved.version', {
                letter: version.outcomeLetter,
                revision: version.revisionNo,
              })}
            </span>
            <span className="text-sm text-text-muted">
              <bdi>{name(version.approvedBy)}</bdi> · {format.date(new Date(version.approvedAt))}
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
