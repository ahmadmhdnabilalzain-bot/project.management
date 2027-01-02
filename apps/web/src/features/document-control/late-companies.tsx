import { type DrawingDetail, MAX_ISSUE_RECIPIENTS } from '@pm/contracts';
import { useRef, useState } from 'react';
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
  // Each opening has a number of its own, so that a late answer closes only the one that asked.
  const openings = useRef(0);
  const [opening, setOpening] = useState<number>();
  const current = drawing.currentRevision;
  if (!current || !drawing.currentRevisionMissing.length || !can('drawing:publish')) return null;
  return (
    <div className="mb-4 flex flex-col items-start gap-3 rounded-card border border-card-line p-4">
      <p>{t('late.notice', { code: current.code })}</p>
      <Button
        variant="secondary"
        onClick={() => {
          openings.current += 1;
          setOpening(openings.current);
        }}
      >
        {t('late.open')}
      </Button>
      {opening !== undefined && (
        <GiveDialog
          key={opening}
          projectId={projectId}
          drawing={drawing}
          current={current}
          onClose={() => {
            setOpening((now) => (now === opening ? undefined : now));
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
  const user = useSignedInUser();
  const give = useIssueRevision(user, projectId, drawing.id, current.id, onClose);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [isTried, setTried] = useState(false);
  // A company can leave the list while the dialog is open: it is then no longer chosen.
  const picked = chosen.filter((id) =>
    drawing.currentRevisionMissing.some((company) => company.organisationId === id),
  );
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
              if (picked.length === 0) return;
              give.mutate(picked);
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
        chosen={picked}
        onChange={(next) => {
          setChosen(next);
          give.reset();
        }}
        limit={MAX_ISSUE_RECIPIENTS}
        disabled={give.isPending}
      />
      {isTried && picked.length === 0 && (
        <p role="alert" className="text-sm text-critical">
          {t('share.chooseOne')}
        </p>
      )}
      {give.error && <ErrorState title={t('late.failed')} error={give.error} />}
    </Dialog>
  );
}
