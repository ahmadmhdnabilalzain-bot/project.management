/**
 * The marks and comments in words: what a screen reader gets of the sheet, and the way to any of
 * them. Each company's layer can be switched on and off.
 */
import type { MarkupAnnotation, MarkupColour, MarkupLayer } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Card, Heading, IconButton } from '../../../components/ui';
import { CommandError } from '../command-error';
import { CommentEntry } from './comment-entry';
import { centreOf } from './geometry';
import { usePlace } from './use-place';
import { TOOL_ICONS, TrashIcon } from './icons';
import { markActions } from './mark-actions';
import type { MarkHost } from './host';
import { useMarkup, type FileMarks } from './provider';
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
  /** A colleague's unfinished layer, which the caller may delete. */
  readonly draft?: MarkupLayer;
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
    ...(layer.state === 'draft' && layer.rowVersion !== null && { draft: layer }),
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
  const isQuiet = layers.length === 0 && markup.comments.length === 0 && !markup.commentsFailed;
  if (!canAct && isQuiet && !markup.note.elsewhere) return null;
  const isSeveralFiles = files.length > 1;

  return (
    <Card className="flex flex-col gap-4">
      <Heading level={2} className="text-lg">
        {t('markup.title')}
      </Heading>
      <WaitingNote typed={markup.note} />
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
              <CommentEntry key={comment.commentId} comment={comment} idPrefix={idPrefix} />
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
              {layer.draft && markup.canDraw(file.fileId) && (
                <RemoveLayer fileId={file.fileId} layer={layer.draft} />
              )}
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
          {markup.commands.removeLayer.error && (
            <CommandError error={markup.commands.removeLayer.error} />
          )}
        </section>
      )}
    </Card>
  );
}

/** Typed words whose place is not on the screen: said, with the way to them. */
export function WaitingNote({ typed }: { readonly typed: MarkHost['note'] }) {
  const { t } = useTranslation('document-control');
  const note = typed.elsewhere;
  if (!note) return null;
  const page = note.kind === 'comment' ? note.anchor.page : note.page;
  return (
    <div
      role="group"
      aria-label={t('markup.waiting.title')}
      className="flex flex-col gap-1 rounded-control border border-attention-line p-2"
    >
      <p className="font-medium text-attention">{t(`markup.waiting.${note.kind}`, { page })}</p>
      <p dir="auto" className="line-clamp-2 text-sm break-words">
        {note.value}
      </p>
      <div className="flex gap-1">
        <Button variant="secondary" size="sm" onClick={typed.goTo}>
          {t('markup.waiting.goTo')}
        </Button>
        <Button variant="ghost" size="sm" onClick={typed.discard}>
          {t('markup.discard')}
        </Button>
      </div>
    </div>
  );
}

function RemoveLayer({ fileId, layer }: { readonly fileId: string; readonly layer: MarkupLayer }) {
  const markup = useMarkup();
  const { t } = useTranslation('document-control');
  if (!markup) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="self-start"
      isLoading={markup.commands.removeLayer.isPending}
      onClick={() => {
        if (window.confirm(t('markup.confirmDeleteLayer'))) {
          markup.commands.removeLayer.mutate({ fileId, layer });
        }
      }}
    >
      {t('markup.deleteLayer', { name: layer.organisationName })}
    </Button>
  );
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
          markup.reveal(fileId, mark.page, centreOf(mark));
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
