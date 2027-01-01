/** What sits on the sheet beside the marks: the numbered pins, and the form for words. */
import { MARKUP_UNIT, type MarkupColour } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { OnSheetForm } from './on-sheet-form';
import { useMarkup } from './provider';
import { COLOUR } from './shapes';

const percent = (value: number) => `${String((value / MARKUP_UNIT) * 100)}%`;
/** A point of the paper as a position. The paper never mirrors, so neither does this. */
const onPaper = (x: number, y: number) => ({
  left: percent(x), // physical-direction-ok: a place on the paper
  top: percent(y),
});
/** The corner of a pin that points at its place. */
const PIN_TIP = 'rounded-full rounded-bl-none'; // physical-direction-ok: the tip stays on the paper

export function SheetNotes({
  fileId,
  page,
  colour,
  isDrawing,
}: {
  readonly fileId: string;
  readonly page: number;
  /** The caller's own colour. */
  readonly colour: MarkupColour;
  readonly isDrawing: boolean;
}) {
  const markup = useMarkup();
  const { t } = useTranslation('document-control');
  if (!markup) return null;
  const { writing } = markup.note;
  const comments = markup.comments.filter(
    (comment) => comment.anchor?.fileId === fileId && comment.anchor.page === page,
  );

  return (
    <>
      {/* Pins keep their size at every zoom, and point with their tip. */}
      {comments.map((comment) =>
        comment.anchor ? (
          <button
            key={comment.commentId}
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="comment-pin"
            title={comment.body}
            className={`absolute flex size-7 -translate-y-full items-center justify-center ${PIN_TIP} border-2 border-paper text-xs font-medium text-paper shadow-elev-2 ${
              isDrawing ? 'pointer-events-none' : ''
            }`}
            style={{
              ...onPaper(comment.anchor.x, comment.anchor.y),
              backgroundColor: COLOUR[comment.colour],
            }}
            onClick={() => {
              // In the full window the list is the one beside the sheet, not the page's.
              const inWindow = document.querySelector('[data-expanded]');
              const entry = inWindow
                ? document.getElementById(`expanded-comment-${comment.commentId}`)
                : document.getElementById(`comment-${comment.commentId}`);
              entry?.scrollIntoView({ block: 'nearest' });
              entry?.focus();
            }}
          >
            {comment.number}
          </button>
        ) : null,
      )}
      {writing?.kind === 'text' && writing.fileId === fileId && (
        <OnSheetForm
          label={t('markup.writing.text')}
          at={[writing.rect[0], writing.rect[1] + writing.rect[3]]}
          page={page === writing.page}
        />
      )}
      {writing?.kind === 'comment' && writing.anchor.fileId === fileId && (
        <>
          <span
            aria-hidden="true"
            data-testid="comment-target"
            className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-paper"
            style={{
              ...onPaper(writing.anchor.x, writing.anchor.y),
              backgroundColor: COLOUR[colour],
            }}
          />
          <OnSheetForm
            label={t(writing.comment ? 'markup.writing.edit' : 'markup.writing.comment')}
            at={[writing.anchor.x, writing.anchor.y]}
            page={page === writing.anchor.page}
          />
        </>
      )}
    </>
  );
}
