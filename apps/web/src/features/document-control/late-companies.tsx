import { type DrawingDetail, MAX_ISSUE_RECIPIENTS } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { useIssueRevision } from './add-queries';
import { CompanyChoice } from './company-choice';

type Current = NonNullable<DrawingDetail['currentRevision']>;

/**
 * Tells the originator that the current revision has not reached every company, one that joined
 * later for example, and lets them give it. The server names those companies to the originator
 * alone, and nothing is given without this step.
 */
export function LateCompanies({
  projectId,
  drawing,
}: {
  readonly projectId: string;
  readonly drawing: DrawingDetail;
}) {
  const { t } = useTranslation('document-control');
  const can = useCan();
  const [isOpen, setOpen] = useState(false);
  const current = drawing.currentRevision;
  if (!current || !drawing.currentRevisionMissing.length || !can('drawing:publish')) return null;
  return (
    <div className="mb-4 flex flex-col items-start gap-3 rounded-card border border-card-line p-4">
      <p>{t('late.notice', { code: current.code })}</p>
      <Button
        variant="secondary"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('late.open')}
      </Button>
      {isOpen && (
        <GiveDialog
          projectId={projectId}
          drawing={drawing}
          current={current}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}

/** Mounted for one opening, so that asking again after a failure is the same operation. */
function GiveDialog({
  projectId,
  drawing,
  current,
  onClose,
}: {
  readonly projectId: string;
  readonly drawing: DrawingDetail;
  readonly current: Current;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const give = useIssueRevision(useSignedInUser(), projectId, drawing.id, current.id);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [isTried, setTried] = useState(false);
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('late.title', { code: current.code })}
      description={t('late.description')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('revise.cancel')}
          </Button>
          <Button
            isLoading={give.isPending}
            onClick={() => {
              setTried(true);
              if (chosen.length === 0) return;
              give.mutate(chosen, { onSuccess: onClose });
            }}
          >
            {t('late.give')}
          </Button>
        </>
      }
    >
      <CompanyChoice
        legend={t('share.companies')}
        companies={drawing.currentRevisionMissing}
        chosen={chosen}
        onChange={setChosen}
        limit={MAX_ISSUE_RECIPIENTS}
      />
      {isTried && chosen.length === 0 && (
        <p role="alert" className="text-sm text-critical">
          {t('share.chooseOne')}
        </p>
      )}
      {give.error && <ErrorState title={t('late.failed')} error={give.error} />}
    </Dialog>
  );
}
