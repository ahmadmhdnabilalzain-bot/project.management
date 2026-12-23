/**
 * What a decision takes with it, shown before it is recorded: the server's own count of the
 * company's drafts on the step, which the decision sends back so that nothing is sealed unseen.
 */
import { useTranslation } from 'react-i18next';
import { useMarkup } from './provider';

export function GoingOut() {
  const markup = useMarkup();
  const { t } = useTranslation('document-control');
  if (!markup?.isEnabled) return null;
  if (markup.isUnsaved || markup.isPreparing) {
    return (
      <p role="status" className="font-medium text-attention">
        {markup.isPreparing
          ? t('markup.goingOut.checking')
          : markup.note.elsewhere
            ? `${t(`markup.waiting.${markup.note.elsewhere.kind}`, {
                page:
                  markup.note.elsewhere.kind === 'comment'
                    ? markup.note.elsewhere.anchor.page
                    : markup.note.elsewhere.page,
              })} ${t('markup.waiting.where')}`
            : t('markup.goingOut.unsaved')}
      </p>
    );
  }
  const { marks, comments } = markup.stepDrafts ?? { marks: 0, comments: 0 };
  if (marks === 0 && comments === 0) return null;
  const parts = [
    marks > 0 && t('markup.markCount', { count: marks }),
    comments > 0 && t('markup.commentCount', { count: comments }),
  ].filter((part): part is string => part !== false);
  const drafts = markup.comments.filter((comment) => comment.state === 'draft');
  return (
    <>
      <p className="font-medium">
        {t('markup.goingOut.with', { what: parts.join(t('markup.goingOut.and')) })}
      </p>
      {drafts.length > 0 && (
        <ol
          aria-label={t('markup.comments')}
          className="max-h-40 overflow-y-auto text-sm"
          // A scrollable region must be reachable by keyboard.
          tabIndex={0}
        >
          {drafts.map((comment) => (
            <li key={comment.commentId} className="flex gap-2 py-0.5">
              <span className="font-medium">{comment.number}.</span>
              <span dir="auto" className="min-w-0 flex-1 break-words">
                {comment.body}
              </span>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
