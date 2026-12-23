/** What a decision takes with it, said before it is recorded. */
import { useTranslation } from 'react-i18next';
import { useMarkup, type Markup } from './provider';

/** Everything of the caller's own that is not sent yet. */
export function countGoingOut(markup: Markup) {
  const marks = [...markup.files.values()].reduce(
    (total, file) => total + (file.draft?.annotations.length ?? 0),
    0,
  );
  const comments = markup.comments.filter(
    (comment) => comment.mine && comment.state === 'draft',
  ).length;
  return { marks, comments };
}

export function GoingOut() {
  const markup = useMarkup();
  const { t } = useTranslation('document-control');
  if (!markup?.isEnabled) return null;
  const { marks, comments } = countGoingOut(markup);
  if (markup.isUnsaved) {
    return (
      <p role="status" className="font-medium text-attention">
        {t('markup.goingOut.unsaved')}
      </p>
    );
  }
  if (marks === 0 && comments === 0) return null;
  const parts = [
    marks > 0 && t('markup.markCount', { count: marks }),
    comments > 0 && t('markup.commentCount', { count: comments }),
  ].filter((part): part is string => part !== false);
  return (
    <p className="font-medium">
      {t('markup.goingOut.with', {
        what: parts.join(t('markup.goingOut.and')),
      })}
    </p>
  );
}
