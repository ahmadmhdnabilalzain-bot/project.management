import { useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, EmptyState, ErrorState, PageHeader, Select, Skeleton } from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { PaperDialog, type PaperRequest } from './paper-dialog';
import { PaperTable } from './paper-table';
import { RemoveDraft } from './remove-draft';
import { NamesError, ShowMore, Stack, useFocusWhenOpenerGone } from './parts';
import { useCompany, useCompanyPapers, usePaperChanges, type Paper } from './queries';
import { usePaperWords } from './words';

export function PapersPage() {
  const { may } = useCompany();
  return may('company_document:view') ? <Papers /> : <NotFoundPage />;
}

function Papers() {
  const { t } = useTranslation('company-papers');
  useDocumentTitle(t('company.title'));
  const { may, organisationId } = useCompany();
  const words = usePaperWords();
  const search: Readonly<Record<string, unknown>> = useSearch({ strict: false });
  const asked = search['company'];
  const [company, setCompany] = useState(typeof asked === 'string' ? asked : organisationId);
  const papers = useCompanyPapers(company);
  const changes = usePaperChanges('company');
  const [request, setRequest] = useState<PaperRequest>();
  const [removing, setRemoving] = useState<Paper>();
  // Nothing new is recorded for a company that left the project; what is held stays readable.
  const hasLeft = words.hasLeft(company);
  const mayCreate = may('company_document:create') && !hasLeft;
  const list = useFocusWhenOpenerGone(
    // Each of these can take the control that was pressed off the page.
    request !== undefined || removing !== undefined || changes.submit.isPending,
    changes.submit.submittedAt,
  );
  return (
    <Stack>
      <PageHeader
        isMain
        title={t('company.title')}
        description={t('company.description')}
        actions={
          mayCreate && (
            <Button
              onClick={() => {
                changes.add.reset();
                setRequest({ adds: true });
              }}
            >
              {t('company.add')}
            </Button>
          )
        }
      />
      {words.companies.length > 1 && (
        <Select
          label={t('company.of')}
          value={company}
          options={words.companies.map((each) => ({
            value: each.organisationId,
            label: each.own
              ? t('company.own', { name: words.companyName(each.organisationId) })
              : words.companyName(each.organisationId),
          }))}
          onChange={(event) => {
            setCompany(event.target.value);
          }}
        />
      )}
      <NamesError />
      {/* Always here, so that focus has somewhere to go when the last row is removed. */}
      <div
        ref={list}
        role="group"
        aria-label={t('company.title')}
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
          <EmptyState headingLevel={2} title={t('company.none')} />
        ) : (
          <>
            <PaperTable
              owner="company"
              caption={t('company.title')}
              papers={papers.rows}
              changes={changes}
              mayCreate={mayCreate}
              mayEdit={may('company_document:edit') && !hasLeft}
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
          owner="company"
          request={request}
          changes={changes}
          companyOrganisationId={company}
          onClose={() => {
            setRequest(undefined);
          }}
        />
      )}
    </Stack>
  );
}
