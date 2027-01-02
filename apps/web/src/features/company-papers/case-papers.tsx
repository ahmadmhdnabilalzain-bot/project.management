import type { ProCaseDetailResponse, ProCaseItemResponse } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, DataTable, Heading } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { isLiveCase } from './case-words';
import { companyDatedState, STATE_TONE } from './paper-state';
import { PAPERS_PATH, PERSON_PATH } from './paths';
import type { useCaseChanges } from './pro-case-queries';
import { useCompany } from './queries';
import { RemovePaperDialog } from './remove-paper-dialog';
import { RenewalDialog } from './renewal-dialog';
import { ScanDialog } from './scan-dialog';
import { useTypeWords } from './words';

/** A paper expires by its own date; a draft or an old one by what it is. */
const stateOf = (item: ProCaseItemResponse) =>
  item.expiryDate === null && item.state === 'submitted'
    ? 'valid'
    : companyDatedState(item.state, item.expiryDate);

/** The papers a case names. The PRO reads their files and adds the renewed one from here. */
export function CasePapers({
  found,
  changes,
}: {
  readonly found: ProCaseDetailResponse;
  readonly changes: ReturnType<typeof useCaseChanges>;
}) {
  const { t } = useTranslation('company-papers');
  const { may } = useCompany();
  const { userId } = useSignedInUser();
  const words = useTypeWords();
  const [filesOf, setFilesOf] = useState<string>();
  const [renewing, setRenewing] = useState<ProCaseItemResponse>();
  const [removing, setRemoving] = useState<ProCaseItemResponse>();

  const mayProcess = may('pro_case:process') && isLiveCase(found.status);
  // Only the PRO who has the case changes anything on it.
  const isMine = mayProcess && found.assignedProUserId === userId;
  const hasRenewal = (item: ProCaseItemResponse) =>
    found.items.some((each) => each.role === 'renewal' && each.typeCode === item.typeCode);
  // The last paper stays: a case that names nothing is cancelled instead.
  const mayRemovePaper =
    may('pro_case:assign') &&
    isLiveCase(found.status) &&
    found.items.filter((item) => item.role === 'subject').length > 1;
  const filed = found.items.find((item) => item.id === filesOf);
  const isWaiting = found.items.some((item) => item.role === 'renewal' && item.state === 'draft');

  const actions = {
    key: 'actions',
    header: t('paper.actions'),
    cell: (item: ProCaseItemResponse) => {
      const type = words.typeByCode(item.typeCode);
      return (
        <span className="flex flex-wrap gap-2">
          {may('pro_case:process') && (
            <Button
              size="sm"
              variant="secondary"
              aria-label={t('scan.openNamed', { type })}
              onClick={() => {
                setFilesOf(item.id);
              }}
            >
              {t('scan.open')}
            </Button>
          )}
          {isMine && item.role === 'subject' && !hasRenewal(item) && (
            <Button
              size="sm"
              variant="secondary"
              aria-label={t('cases.uploadNamed', { type })}
              onClick={() => {
                changes.renew.reset();
                setRenewing(item);
              }}
            >
              {t('cases.upload')}
            </Button>
          )}
          {mayRemovePaper && item.role === 'subject' && (
            <Button
              size="sm"
              variant="secondary"
              aria-label={t('cases.removeNamed', { type })}
              onClick={() => {
                changes.remove.reset();
                setRemoving(item);
              }}
            >
              {t('cases.remove')}
            </Button>
          )}
        </span>
      );
    },
  };
  const owner = found.personId === null ? 'company_document:view' : 'person_document:view';

  return (
    <section className="flex flex-col gap-2">
      <Heading level={2}>{t('cases.papers')}</Heading>
      {may(owner) && (
        <p>
          {found.personId === null ? (
            <Link
              to={PAPERS_PATH}
              search={{ company: found.companyOrganisationId }}
              className="text-sm font-medium underline"
            >
              {t('cases.openPapers')}
            </Link>
          ) : (
            <Link
              to={PERSON_PATH}
              params={{ personId: found.personId }}
              className="text-sm font-medium underline"
            >
              {t('cases.openPapers')}
            </Link>
          )}
        </p>
      )}
      {found.items.length === 0 ? (
        <p className="text-text-muted">{t('cases.noPapers')}</p>
      ) : (
        <DataTable
          caption={t('cases.papers')}
          isCaptionHidden
          rows={found.items}
          getRowId={(item) => item.id}
          columns={[
            {
              key: 'type',
              header: t('paper.type'),
              cell: (item) => words.typeByCode(item.typeCode),
            },
            { key: 'role', header: t('cases.role'), cell: (item) => t(`cases.${item.role}`) },
            {
              key: 'number',
              header: t('paper.number'),
              cell: (item) => <bdi dir="ltr">{item.reference ?? '—'}</bdi>,
            },
            {
              key: 'expires',
              header: t('paper.expires'),
              cell: (item) => words.day(item.expiryDate),
            },
            {
              key: 'state',
              header: t('paper.state'),
              cell: (item) => (
                <Badge tone={STATE_TONE[stateOf(item)]}>{t(`paper.states.${stateOf(item)}`)}</Badge>
              ),
            },
            // HR reads the files on the person's or the company's own page.
            ...(may('pro_case:process') || mayRemovePaper ? [actions] : []),
          ]}
        />
      )}
      {mayProcess && found.assignedProUserId === null && (
        <p className="text-sm text-text-muted">{t('cases.startFirst')}</p>
      )}
      {isWaiting && <p className="text-sm text-text-muted">{t('cases.waiting')}</p>}
      {filed && (
        <ScanDialog
          source={{ caseId: found.id }}
          documentId={filed.id}
          typeName={words.typeByCode(filed.typeCode)}
          isCurrent={filed.state === 'draft'}
          mayAdd={isMine}
          mayRemove={isMine}
          onClose={() => {
            setFilesOf(undefined);
          }}
        />
      )}
      {removing && (
        <RemovePaperDialog
          item={removing}
          typeName={words.typeByCode(removing.typeCode)}
          changes={changes}
          onClose={() => {
            setRemoving(undefined);
          }}
        />
      )}
      {renewing && (
        <RenewalDialog
          subject={renewing}
          isCompany={found.subjectKind === 'company'}
          changes={changes}
          onClose={() => {
            setRenewing(undefined);
          }}
        />
      )}
    </section>
  );
}
