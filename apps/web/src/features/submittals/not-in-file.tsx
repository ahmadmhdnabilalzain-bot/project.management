import type { SubmittalStampedFile } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { useReviewMarks } from './review-marks';

/** Beside the stamped file: what it does not carry, and the way to it. */
export function NotInFile({
  stamped,
  onShow,
}: {
  readonly stamped: SubmittalStampedFile;
  readonly onShow: (attachmentId: string) => void;
}) {
  const { t } = useTranslation('document-control');
  const { marks, comments } = useReviewMarks(stamped.sourceAttachmentId);
  if (marks === 0 && comments === 0) return null;
  const what = [
    marks > 0 && t('markup.markCount', { count: marks }),
    comments > 0 && t('markup.commentCount', { count: comments }),
  ]
    .filter((part): part is string => part !== false)
    .join(t('markup.goingOut.and'));
  return (
    <div className="flex max-w-80 flex-col items-start gap-2 rounded-control border border-attention-line bg-attention-tint px-3 py-2 text-sm">
      <p className="font-medium">{t('submittals.answer.notInFile', { what })}</p>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => {
          onShow(stamped.sourceAttachmentId);
        }}
      >
        {t('submittals.answer.seeMarks')}
      </Button>
    </div>
  );
}
