/** One numbered comment in the list beside the sheet. */
import { useTranslation } from 'react-i18next';
import { Button, IconButton } from '../../../components/ui';
import { PencilIcon, TrashIcon } from './icons';
import { useMarkup, type NumberedComment } from './provider';
import { COLOUR } from './shapes';
import { usePlace } from './use-place';

export function CommentEntry({
  comment,
  idPrefix,
}: {
  readonly comment: NumberedComment;
  readonly idPrefix: string;
}) {
  const markup = useMarkup();
  const { t } = useTranslation('document-control');
  const place = usePlace();
  if (!markup) return null;
  const { anchor } = comment;
  // A draft seen here is one's own company's: any writer of the step may delete it.
  const isDraft = comment.state === 'draft' && markup.canComment;
  const isMine = comment.mine && isDraft;
  return (
    <li
      id={`${idPrefix}comment-${comment.commentId}`}
      tabIndex={-1}
      className="flex gap-2 rounded-control border border-divider p-2"
    >
      <span
        className="flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium text-paper"
        style={{ backgroundColor: COLOUR[comment.colour] }}
      >
        {comment.number}
      </span>
      <div className="min-w-0 flex-1">
        <p dir="auto" className="break-words whitespace-pre-wrap">
          {comment.body}
        </p>
        <p className="text-sm text-text-muted">
          <bdi>{comment.organisationName}</bdi>
          {anchor && ` · ${place(anchor.page, [anchor.x, anchor.y])}`}
          {comment.state === 'draft' && ` · ${t('markup.notSent')}`}
          {comment.aiAssisted && ` · ${t('markup.aiAssisted')}`}
          {comment.aiAssisted && ` · ${t('markup.aiAssisted')}`}
        </p>
        <div className="flex flex-wrap items-center gap-1">
          {anchor && markup.files.has(anchor.fileId) && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('markup.showNamed', { number: comment.number })}
              onClick={() => {
                markup.reveal(anchor.fileId, anchor.page, [anchor.x, anchor.y]);
              }}
            >
              {t('markup.show')}
            </Button>
          )}
          {isMine && anchor && (
            <IconButton
              label={t('markup.editNamed', { number: comment.number })}
              icon={<PencilIcon />}
              onClick={() => {
                markup.reveal(anchor.fileId, anchor.page, [anchor.x, anchor.y]);
                markup.note.open({ kind: 'comment', anchor, comment, value: comment.body });
              }}
            />
          )}
          {isDraft && (
            <IconButton
              label={t('markup.deleteComment', { number: comment.number })}
              icon={<TrashIcon />}
              aria-disabled={markup.commands.remove.isPending}
              onClick={() => {
                markup.commands.remove.mutate(comment);
              }}
            />
          )}
        </div>
      </div>
    </li>
  );
}
