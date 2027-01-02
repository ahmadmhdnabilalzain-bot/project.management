import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, DataTable, ErrorState } from '../../components/ui';
import { companyDatedState, paperState, STATE_TONE } from './paper-state';
import { useCompany, type Paper, type PaperOwner, type usePaperChanges } from './queries';
import { ScanDialog } from './scan-dialog';
import { SendToProDialog } from './send-to-pro';
import { usePaperWords } from './words';

const numberOf = (paper: Paper) =>
  ('numberMask' in paper ? paper.numberMask : paper.referenceNo) ?? '—';

/** One owner's papers: what each is, until when, and what can be done with it. */
export function PaperTable({
  owner,
  caption,
  papers,
  changes,
  mayCreate,
  mayEdit,
  onRenew,
  onRemove,
}: {
  readonly owner: PaperOwner;
  readonly caption: string;
  readonly papers: readonly Paper[];
  readonly changes: ReturnType<typeof usePaperChanges>;
  readonly mayCreate: boolean;
  readonly mayEdit: boolean;
  readonly onRenew: (paper: Paper) => void;
  /** The page asks first: this table is gone when its last row is. */
  readonly onRemove: (paper: Paper) => void;
}) {
  const { t } = useTranslation('company-papers');
  const words = usePaperWords();
  // By id, so that the dialog follows the paper as the list is read again.
  const [filesOf, setFilesOf] = useState<string>();
  const filed = papers.find((paper) => paper.id === filesOf);
  const { may } = useCompany();
  const [sending, setSending] = useState<Paper>();
  const [isSent, setSent] = useState(false);
  /** Health papers stay with HR: the PRO holds no health permission. */
  const maySend = (paper: Paper) =>
    may('pro_case:create') &&
    paper.state === 'submitted' &&
    words.types.find((each) => each.id === paper.documentTypeId)?.health === false;

  /** The date a paper expires and what that makes it; no state while its type is unread. */
  const standing = (paper: Paper) => {
    const type = words.types.find((each) => each.id === paper.documentTypeId);
    if (type?.expirySource === 'organisation_licence' && 'companyOrganisationId' in paper) {
      const expiry = words.licenceExpiry(paper.companyOrganisationId);
      return { expiry, state: companyDatedState(paper.state, expiry) };
    }
    return { expiry: paper.expiryDate, state: type ? paperState(paper) : undefined };
  };

  return (
    <>
      <DataTable
        caption={caption}
        isCaptionHidden
        rows={papers}
        getRowId={(paper) => paper.id}
        columns={[
          {
            key: 'type',
            header: t('paper.type'),
            cell: (paper) => words.typeName(paper.documentTypeId),
          },
          {
            key: 'number',
            header: t('paper.number'),
            cell: (paper) => <bdi dir="ltr">{numberOf(paper)}</bdi>,
          },
          { key: 'issued', header: t('paper.issued'), cell: (paper) => words.day(paper.issueDate) },
          {
            key: 'expires',
            header: t('paper.expires'),
            cell: (paper) => words.day(standing(paper).expiry),
          },
          {
            key: 'state',
            header: t('paper.state'),
            cell: (paper) => {
              const { state } = standing(paper);
              if (state === undefined) return '—';
              return <Badge tone={STATE_TONE[state]}>{t(`paper.states.${state}`)}</Badge>;
            },
          },
          {
            key: 'actions',
            header: t('paper.actions'),
            cell: (paper) => {
              const type = words.typeName(paper.documentTypeId);
              const files = (
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={t('scan.openNamed', { type })}
                  onClick={() => {
                    setFilesOf(paper.id);
                  }}
                >
                  {t('scan.open')}
                </Button>
              );
              if (paper.state === 'draft' && mayEdit) {
                return (
                  <span className="flex flex-wrap gap-2">
                    {files}
                    <Button
                      key="submit"
                      size="sm"
                      variant="secondary"
                      aria-label={t('paper.submitNamed', { type })}
                      disabled={changes.submit.isPending}
                      onClick={() => {
                        changes.submit.mutate(paper);
                      }}
                    >
                      {t('paper.submit')}
                    </Button>
                    <Button
                      key="remove"
                      size="sm"
                      variant="secondary"
                      aria-label={t('paper.removeNamed', { type })}
                      onClick={() => {
                        onRemove(paper);
                      }}
                    >
                      {t('paper.remove')}
                    </Button>
                  </span>
                );
              }
              return (
                <span className="flex flex-wrap gap-2">
                  {files}
                  {paper.state === 'submitted' && mayCreate && (
                    <Button
                      key="renew"
                      size="sm"
                      variant="secondary"
                      aria-label={t('paper.renewNamed', { type })}
                      onClick={() => {
                        onRenew(paper);
                      }}
                    >
                      {t('paper.renew')}
                    </Button>
                  )}
                  {maySend(paper) && (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={t('paper.sendNamed', { type })}
                      onClick={() => {
                        setSent(false);
                        setSending(paper);
                      }}
                    >
                      {t('paper.send')}
                    </Button>
                  )}
                </span>
              );
            },
          },
        ]}
      />
      {filed && (
        <ScanDialog
          source={owner}
          documentId={filed.id}
          typeName={words.typeName(filed.documentTypeId)}
          isCurrent={filed.state === 'draft' || filed.state === 'submitted'}
          mayAdd={mayCreate}
          mayRemove={mayEdit}
          onClose={() => {
            setFilesOf(undefined);
          }}
        />
      )}
      {sending && (
        <SendToProDialog
          owner={owner}
          paper={sending}
          typeName={words.typeName(sending.documentTypeId)}
          onSent={() => {
            setSent(true);
          }}
          onClose={() => {
            setSending(undefined);
          }}
        />
      )}
      {isSent && <p role="status">{t('cases.sent')}</p>}
      {changes.submit.error !== null && (
        <ErrorState
          title={t('failed')}
          description={t('notSaved')}
          error={changes.submit.error}
          headingLevel={3}
        />
      )}
    </>
  );
}
