import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { EditJob } from './edit-job';
import { OffboardDialog } from './offboard-dialog';
import { PaperDialog, type PaperRequest } from './paper-dialog';
import { PaperTable } from './paper-table';
import { RemoveDraft } from './remove-draft';
import { NamesError, ShowMore, Stack, useFocusWhenOpenerGone } from './parts';
import { PEOPLE_PATH } from './paths';
import {
  useCompany,
  useOffboardPerson,
  usePaperChanges,
  usePerson,
  usePersonPapers,
  type Paper,
} from './queries';
import { usePaperWords } from './words';

export function PersonPage() {
  const { may } = useCompany();
  const params: Readonly<Record<string, unknown>> = useParams({ strict: false });
  const personId = String(params['personId']);
  return may('worker:view') ? <Person key={personId} personId={personId} /> : <NotFoundPage />;
}

function Person({ personId }: { readonly personId: string }) {
  const { t } = useTranslation('company-papers');
  const { may } = useCompany();
  const person = usePerson(personId);
  const papers = usePersonPapers(personId);
  const changes = usePaperChanges({ personId });
  const words = usePaperWords();
  const [request, setRequest] = useState<PaperRequest>();
  const [removing, setRemoving] = useState<Paper>();
  const [isEditing, setEditing] = useState(false);
  const [isLeaving, setLeaving] = useState(false);
  const offboard = useOffboardPerson(personId);
  const list = useFocusWhenOpenerGone(
    // Each of these can take the control that was pressed off the page.
    request !== undefined || removing !== undefined || isLeaving || changes.submit.isPending,
    changes.submit.submittedAt,
  );
  useDocumentTitle(person.data?.fullName ?? t('people.title'));

  if (person.isPending) return <Skeleton />;
  if (person.data === undefined) {
    return (
      <ErrorState
        title={t('loadFailed')}
        error={person.error}
        onRetry={() => void person.refetch()}
      />
    );
  }
  const record = person.data;
  const hasCompanyLeft = words.hasLeft(record.employerOrganisationId);
  const hasLeft = record.status === 'offboarded';
  // A record of somebody who left, or whose company left, is kept as it is.
  const isClosed = hasLeft || hasCompanyLeft;
  const mayCreate = may('person_document:create') && !isClosed;
  const job = [
    words.companyName(record.employerOrganisationId),
    record.staffRoleId === null ? t('people.noJob') : words.roleName(record.staffRoleId),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Stack>
      <PageHeader
        title={record.fullName}
        breadcrumbs={[{ label: t('person.back'), to: PEOPLE_PATH }, { label: record.fullName }]}
        description={job}
        actions={
          <>
            {may('worker:edit') && !isClosed && (
              <Button
                variant="secondary"
                onClick={() => {
                  setEditing(true);
                }}
              >
                {t(record.staffRoleId === null ? 'person.complete' : 'person.change')}
              </Button>
            )}
            {may('worker:offboard') && !isClosed && (
              <Button
                variant="secondary"
                onClick={() => {
                  offboard.reset();
                  setLeaving(true);
                }}
              >
                {t('person.offboard')}
              </Button>
            )}
            {mayCreate && (
              <Button
                onClick={() => {
                  changes.add.reset();
                  setRequest({ adds: true });
                }}
              >
                {t('person.add')}
              </Button>
            )}
          </>
        }
      />
      {hasLeft && <p className="text-sm text-text-muted">{t('person.left')}</p>}
      <NamesError />
      {hasCompanyLeft && <p className="text-sm text-text-muted">{t('person.companyLeft')}</p>}
      {/* Always here, so that focus has somewhere to go when the last row is removed. */}
      <div
        ref={list}
        role="group"
        aria-label={t('person.papers')}
        tabIndex={-1}
        className="flex flex-col gap-4"
      >
        {papers.isPending ? (
          <Skeleton />
        ) : papers.data === undefined ? (
          <ErrorState
            title={t('loadFailed')}
            error={papers.error}
            onRetry={() => void papers.refetch()}
          />
        ) : papers.rows.length === 0 ? (
          <EmptyState headingLevel={2} title={t('person.none')} />
        ) : (
          <>
            <PaperTable
              owner={{ personId }}
              caption={t('person.papers')}
              papers={papers.rows}
              changes={changes}
              mayCreate={mayCreate}
              mayEdit={may('person_document:edit') && !isClosed}
              onRemove={(paper) => {
                changes.remove.reset();
                setRemoving(paper);
              }}
              onRenew={(paper) => {
                changes.renew.reset();
                setRequest({ renews: paper });
              }}
            />
            <ShowMore list={papers} />
          </>
        )}
      </div>
      {removing && (
        <RemoveDraft
          paper={removing}
          changes={changes}
          onClose={() => {
            setRemoving(undefined);
          }}
        />
      )}
      {request && (
        <PaperDialog
          owner={{ personId }}
          request={request}
          changes={changes}
          onClose={() => {
            setRequest(undefined);
          }}
        />
      )}
      {isLeaving && (
        <OffboardDialog
          record={record}
          offboard={offboard}
          onClose={() => {
            setLeaving(false);
          }}
        />
      )}
      {isEditing && (
        <EditJob
          record={record}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </Stack>
  );
}
