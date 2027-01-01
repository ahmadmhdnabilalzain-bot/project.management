import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, DataTable, ErrorState } from '../../components/ui';
import { RemoveDraft } from './remove-draft';
import { companyDatedState, paperState, STATE_TONE } from './paper-state';
import type { Paper, PaperOwner, usePaperChanges } from './queries';
import { ScanDialog } from './scan-dialog';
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
}: {
  readonly owner: PaperOwner;
  readonly caption: string;
  readonly papers: readonly Paper[];
  readonly changes: ReturnType<typeof usePaperChanges>;
  readonly mayCreate: boolean;
  readonly mayEdit: boolean;
  readonly onRenew: (paper: Paper) => void;
}) {
  const { t } = useTranslation('company-papers');
  const words = usePaperWords();
  const [removing, setRemoving] = useState<Paper>();
  // By id, so that the dialog follows the paper as the list is read again.
  const [filesOf, setFilesOf] = useState<string>();
  const filed = papers.find((paper) => paper.id === filesOf);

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
                      size="sm"
                      variant="secondary"
                      aria-label={t('paper.removeNamed', { type })}
                      onClick={() => {
                        changes.remove.reset();
                        setRemoving(paper);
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
                </span>
              );
            },
          },
        ]}
      />
      {filed && (
        <ScanDialog
          owner={owner}
          paper={filed}
          mayAdd={mayCreate}
          mayRemove={mayEdit}
          onClose={() => {
            setFilesOf(undefined);
          }}
        />
      )}
      {removing && (
        <RemoveDraft
          paper={removing}
          changes={changes}
          onClose={() => {
            setRemoving(undefined);
          }}
        />
      )}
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
