/**
 * The marks and comments in words: what a screen reader gets of the sheet, and the way to any of
 * them. Each company's layer can be switched on and off.
 */
import type { MarkupAnnotation, MarkupColour } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Card, Heading, IconButton } from '../../../components/ui';
import { CommandError } from '../command-error';
import { centreOf, placeOf } from './geometry';
import { PencilIcon, TOOL_ICONS, TrashIcon } from './icons';
import { markActions } from './mark-actions';
import { useMarkup, type FileMarks, type NumberedComment } from './provider';
import { COLOUR } from './shapes';

const TOOL_OF = {
  pen: 'pen',
  highlight: 'highlight',
  rectangle: 'rectangle',
  cloud: 'cloud',
  arrow: 'arrow',
  text: 'text',
  callout: 'text',
} as const;

interface Layer {
  readonly key: string;
  readonly name: string;
  readonly colour: MarkupColour;
  readonly marks: readonly MarkupAnnotation[];
  readonly isMine: boolean;
  readonly isSealed: boolean;
}

function layersOf(file: FileMarks, mine: string): Layer[] {
  const own: Layer[] = file.draft
    ? [
        {
          key: 'mine',
          name: mine,
          colour: file.colour,
          marks: file.draft.annotations,
          isMine: true,
          isSealed: false,
        },
      ]
    : [];
  const others = file.layers.map((layer) => ({
    key: layer.layerId,
    name: layer.organisationName,
    colour: layer.colour,
    marks: layer.document.annotations,
    isMine: false,
    isSealed: layer.state === 'sealed',
  }));
  return [...own, ...others].filter((layer) => layer.marks.length > 0);
}

export function ReviewNotes({ idPrefix = '' }: { readonly idPrefix?: string }) {
  const markup = useMarkup();
  const { t } = useTranslation('document-control');
  if (!markup?.isEnabled) return null;
  const files = [...markup.files.values()];
  const layers = files.flatMap((file) =>
    layersOf(file, t('markup.mine')).map((layer) => ({ file, layer })),
  );
  const canAct = markup.canComment || files.some((file) => markup.canDraw(file.fileId));
  if (!canAct && layers.length === 0 && markup.comments.length === 0 && !markup.commentsFailed) {
    return null;
  }
  const isSeveralFiles = files.length > 1;

  return (
    <Card className="flex flex-col gap-4">
      <Heading level={2} className="text-lg">
        {t('markup.title')}
      </Heading>
      {markup.commentsFailed && (
        <p role="alert" className="text-sm font-medium text-critical">
          {t('markup.commentsFailed')}
        </p>
      )}
      {layers.length === 0 && markup.comments.length === 0 && (
        <p className="text-sm text-text-muted">{t('markup.empty')}</p>
      )}
      {markup.comments.length > 0 && (
        <section aria-label={t('markup.comments')} className="flex flex-col gap-2">
          <Heading level={3} className="text-sm font-medium text-text-muted">
            {t('markup.comments')}
          </Heading>
          <ol className="flex flex-col gap-2">
            {markup.comments.map((comment) => (
              <Comment key={comment.commentId} comment={comment} idPrefix={idPrefix} />
            ))}
          </ol>
          {markup.commands.remove.error && <CommandError error={markup.commands.remove.error} />}
        </section>
      )}
      {layers.length > 0 && (
        <section aria-label={t('markup.marks')} className="flex flex-col gap-3">
          <Heading level={3} className="text-sm font-medium text-text-muted">
            {t('markup.marks')}
          </Heading>
          {layers.map(({ file, layer }) => (
            <div key={`${file.fileId}:${layer.key}`} className="flex flex-col gap-1">
              <label className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2">
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-accent"
                  checked={!markup.hidden.has(layer.key)}
                  onChange={() => {
                    markup.toggle(layer.key);
                  }}
                />
                <span
                  aria-hidden="true"
                  className="size-3 shrink-0 rounded-full"
                  style={{ backgroundColor: COLOUR[layer.colour] }}
                />
                <span className="font-medium whitespace-nowrap">
                  <bdi>{layer.name}</bdi>
                </span>
                <span className="text-sm whitespace-nowrap text-text-muted">
                  {t('markup.markCount', { count: layer.marks.length })}
                  {!layer.isSealed && ` · ${t('markup.notSent')}`}
                </span>
              </label>
              {isSeveralFiles && (
                <p className="text-sm break-all text-text-muted">
                  <bdi>{file.filename}</bdi>
                </p>
              )}
              <ul
                aria-label={t('markup.marksOf', { name: layer.name })}
                className="flex max-h-56 flex-col overflow-y-auto"
              >
                {layer.marks.map((mark, index) => (
                  <Mark
                    key={index}
                    fileId={file.fileId}
                    mark={mark}
                    index={index}
                    isMine={layer.isMine && markup.canDraw(file.fileId)}
                  />
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
    </Card>
  );
}

function usePlace() {
  const { t } = useTranslation('document-control');
  return (page: number, at: readonly [number, number]) =>
    t('markup.place', { page, place: t(`markup.places.${placeOf(at)}`) });
}

function Mark({
  fileId,
  mark,
  index,
  isMine,
}: {
  readonly fileId: string;
  readonly mark: MarkupAnnotation;
  readonly index: number;
  readonly isMine: boolean;
}) {
  const markup = useMarkup();
  const { t } = useTranslation('document-control');
  const place = usePlace();
  if (!markup) return null;
  const actions = markActions(markup, fileId);
  const name = t(`markup.tool.${TOOL_OF[mark.kind]}`);
  const where = place(mark.page, centreOf(mark));
  const isSelected =
    isMine && markup.selected?.fileId === fileId && markup.selected.index === index;
  return (
    <li className={`flex items-center gap-1 rounded-control ${isSelected ? 'bg-accent-soft' : ''}`}>
      <button
        type="button"
        aria-current={isSelected ? 'true' : undefined}
        className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-control px-2 text-start hover:bg-surface-2"
        onClick={() => {
          actions.reveal(mark);
          if (isMine) {
            markup.setTool('select');
            markup.select({ fileId, index });
          }
        }}
      >
        <span className="text-text-muted">{TOOL_ICONS[TOOL_OF[mark.kind]]}</span>
        <span className="min-w-0 text-sm">
          <span className="font-medium">{name}</span>
          <span className="text-text-muted">, {where}</span>
          {(mark.kind === 'text' || mark.kind === 'callout') && (
            <span dir="auto" className="block truncate">
              {mark.text}
            </span>
          )}
        </span>
      </button>
      {isMine && (
        <IconButton
          label={t('markup.deleteNamed', { name, where })}
          icon={<TrashIcon />}
          onClick={() => {
            actions.remove(index);
          }}
        />
      )}
    </li>
  );
}

function Comment({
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
  const isMine = comment.mine && comment.state === 'draft' && markup.canComment;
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
          {isMine && (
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
