import type { PersonRecordResponse } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { FormDialog } from './form-dialog';
import { JobFields, type Job, isComplete } from './job-fields';
import { PaperDialog, type PaperRequest } from './paper-dialog';
import { PaperTable } from './paper-table';
import { NamesError, ShowMore, Stack, useFocusWhenOpenerGone } from './parts';
import { PEOPLE_PATH } from './paths';
import {
  useChangePerson,
  useCompany,
  usePaperChanges,
  usePerson,
  usePersonPapers,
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
  const [isEditing, setEditing] = useState(false);
  const list = useFocusWhenOpenerGone(request !== undefined);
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
  const hasLeft = record.status === 'offboarded';
  const mayCreate = may('person_document:create') && !hasLeft;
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
            {may('worker:edit') && !hasLeft && (
              <Button
                variant="secondary"
                onClick={() => {
                  setEditing(true);
                }}
              >
                {t(record.staffRoleId === null ? 'person.complete' : 'person.change')}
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
        <div
          ref={list}
          role="group"
          aria-label={t('person.papers')}
          tabIndex={-1}
          className="flex flex-col gap-4"
        >
          <PaperTable
            caption={t('person.papers')}
            papers={papers.rows}
            changes={changes}
            mayCreate={mayCreate}
            mayEdit={may('person_document:edit')}
            onRenew={(paper) => {
              changes.renew.reset();
              setRequest({ renews: paper });
            }}
          />
          <ShowMore list={papers} />
        </div>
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

function EditJob({
  record,
  onClose,
}: {
  readonly record: PersonRecordResponse;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('company-papers');
  const change = useChangePerson(record.id);
  const [job, setJob] = useState<Job>({
    staffRoleId: record.staffRoleId ?? '',
    emirateProfile: record.emirateProfile ?? '',
    residencyRegime: record.residencyRegime ?? '',
  });
  const [isMissing, setMissing] = useState(false);
  return (
    <FormDialog
      title={t(record.staffRoleId === null ? 'person.complete' : 'person.change')}
      submitLabel={t('paper.saveDraft')}
      isSaving={change.isPending}
      error={change.error}
      onClose={onClose}
      onSubmit={() => {
        if (!isComplete(job)) {
          setMissing(true);
          return;
        }
        change.mutate({ body: job, rowVersion: record.rowVersion }, { onSuccess: onClose });
      }}
    >
      <JobFields job={job} onChange={setJob} isMissing={isMissing} />
    </FormDialog>
  );
}
