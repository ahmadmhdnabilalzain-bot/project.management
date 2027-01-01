import { useTranslation } from 'react-i18next';
import { Badge, Button, DataTable, ErrorState } from '../../components/ui';
import { paperState, STATE_TONE } from './paper-state';
import type { Paper, usePaperChanges } from './queries';
import { usePaperWords } from './words';

const numberOf = (paper: Paper) =>
  ('numberMask' in paper ? paper.numberMask : paper.referenceNo) ?? '—';

/** One owner's papers: what each is, until when, and what can be done with it. */
export function PaperTable({
  caption,
  papers,
  changes,
  mayCreate,
  mayEdit,
  onRenew,
}: {
  readonly caption: string;
  readonly papers: readonly Paper[];
  readonly changes: ReturnType<typeof usePaperChanges>;
  readonly mayCreate: boolean;
  readonly mayEdit: boolean;
  readonly onRenew: (paper: Paper) => void;
}) {
  const { t } = useTranslation('company-papers');
  const words = usePaperWords();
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
            cell: (paper) => words.day(paper.expiryDate),
          },
          {
            key: 'state',
            header: t('paper.state'),
            cell: (paper) => {
              const state = paperState(paper);
              return <Badge tone={STATE_TONE[state]}>{t(`paper.states.${state}`)}</Badge>;
            },
          },
          {
            key: 'actions',
            header: t('paper.actions'),
            cell: (paper) => {
              const type = words.typeName(paper.documentTypeId);
              if (paper.state === 'draft' && mayEdit) {
                return (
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
                );
              }
              return paper.state === 'submitted' && mayCreate ? (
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
              ) : null;
            },
          },
        ]}
      />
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
