/** The tools, undo and redo, and where the drawing stands with the server. */
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, IconButton, Toolbar } from '../../../components/ui';
import { problemTextKey } from '../../../api/problem-text';
import { RedoIcon, TOOL_ICONS, TrashIcon, UndoIcon } from './icons';
import { markActions } from './mark-actions';
import { useSubmittalTitle } from '../submittal-text';
import { useMarkup, type FileMarks } from './provider';
import { COLOUR } from './shapes';
import { TOOLS } from './tools';

const Divider = () => <span aria-hidden="true" className="mx-1 h-6 w-px bg-divider-strong" />;

export function MarkToolbar({ fileId }: { readonly fileId: string }) {
  const markup = useMarkup();
  const { t } = useTranslation('document-control');
  const file = markup?.files.get(fileId);
  if (!markup || !file || file.hasFailed) return null;
  const canDraw = markup.canDraw(fileId);
  const tools = TOOLS.filter(
    ({ tool }) => tool === 'pan' || (tool === 'comment' ? markup.canComment : canDraw),
  );
  // A reader has nothing to choose between.
  if (tools.length < 2) return null;
  const selected = markup.selected?.fileId === fileId ? markup.selected.index : undefined;

  return (
    <Toolbar label={t('markup.tools')} className="flex flex-wrap items-center gap-x-1">
      {/* Each group wraps as a whole, so no button is left alone on a row. */}
      <div className="flex flex-wrap items-center gap-0.5">
        {tools.map(({ tool, key }) => {
          const name = t(`markup.tool.${tool}`);
          const isOn = markup.tool === tool;
          return (
            <Fragment key={tool}>
              {tool === 'pen' && <Divider />}
              <IconButton
                label={name}
                title={`${name} (${key.toUpperCase()})`}
                aria-pressed={isOn}
                aria-keyshortcuts={key}
                icon={TOOL_ICONS[tool]}
                className={
                  isOn ? 'border-accent bg-accent-soft text-accent-text' : 'border-transparent'
                }
                onClick={() => {
                  markup.setTool(tool);
                }}
              />
            </Fragment>
          );
        })}
      </div>
      {canDraw && (
        <div className="flex items-center gap-0.5">
          <Divider />
          <IconButton
            label={t('markup.undo')}
            title={`${t('markup.undo')} (Ctrl+Z)`}
            icon={<UndoIcon />}
            className="border-transparent rtl:-scale-x-100"
            aria-disabled={!file.draft?.canUndo}
            onClick={() => {
              markup.select(undefined);
              file.store?.undo();
            }}
          />
          <IconButton
            label={t('markup.redo')}
            title={`${t('markup.redo')} (Ctrl+Shift+Z)`}
            icon={<RedoIcon />}
            className="border-transparent rtl:-scale-x-100"
            aria-disabled={!file.draft?.canRedo}
            onClick={() => {
              markup.select(undefined);
              file.store?.redo();
            }}
          />
          <IconButton
            label={t('markup.delete')}
            title={`${t('markup.delete')} (Delete)`}
            icon={<TrashIcon />}
            className="border-transparent"
            aria-disabled={selected === undefined}
            onClick={() => {
              if (selected !== undefined) markActions(markup, fileId).remove(selected);
            }}
          />
        </div>
      )}
    </Toolbar>
  );
}

/**
 * Above the tools: in the full window, which sheet this is and the way to the decision; always,
 * the caller's colour and whether the server has the marks.
 */
export function MarkHeader({
  fileId,
  leave,
}: {
  readonly fileId: string;
  readonly leave: (() => void) | undefined;
}) {
  const markup = useMarkup();
  const { t } = useTranslation('document-control');
  const titleOf = useSubmittalTitle();
  const file = markup?.files.get(fileId);
  if (!markup || !file) return null;
  const { submittal } = markup;
  const canDecide = submittal.reviewSteps.some((step) => step.choices.length > 0);
  const refs = [submittal.ref, submittal.drawingRef].filter((ref) => ref !== null);
  const toDecision = (shrink: () => void) => {
    shrink();
    // The page is there again once the window has been left.
    requestAnimationFrame(() => {
      const first = document.querySelector<HTMLElement>('#decision-area input');
      first?.scrollIntoView({ block: 'center' });
      first?.focus({ preventScroll: true });
    });
  };

  if (file.hasFailed) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-divider p-2">
        <p className="text-sm font-medium text-critical">{t('markup.loadFailed')}</p>
        <Button variant="secondary" size="sm" onClick={file.retry}>
          {t('viewer.tryAgain')}
        </Button>
      </div>
    );
  }
  const canDraw = markup.canDraw(fileId);
  if (!leave && !canDraw && !file.store) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-divider px-3 py-1">
      {leave && (
        <div className="flex min-w-0 grow flex-col py-1">
          <p className="truncate text-lg font-semibold">
            <bdi>{titleOf(submittal)}</bdi>
          </p>
          <p className="truncate text-sm text-text-muted">
            {refs.map((ref) => (
              <span key={ref}>
                <bdi>{ref}</bdi>
                {' · '}
              </span>
            ))}
            {t('submittals.revisionNo', { number: submittal.revisionNo })}
          </p>
        </div>
      )}
      {canDraw && (
        <p className="flex items-center gap-2 text-sm text-text-muted">
          <span
            aria-hidden="true"
            className="size-3 rounded-full"
            style={{ backgroundColor: COLOUR[file.colour] }}
          />
          {t('markup.yourColour')}
        </p>
      )}
      <SaveState file={file} />
      {markup.isFull(fileId, markup.tool) && canDraw && (
        <p role="alert" className="w-full text-sm font-medium text-attention">
          {t('markup.full')}
        </p>
      )}
      {leave && canDecide && (
        <Button
          size="sm"
          onClick={() => {
            toDecision(leave);
          }}
        >
          {t('markup.toDecision')}
        </Button>
      )}
    </div>
  );
}

/** Whether the server has what is on the screen, and what to do when it does not. */
export function SaveState({ file }: { readonly file: FileMarks }) {
  const { t } = useTranslation(['document-control', 'errors']);
  const { draft, store } = file;
  if (!draft || !store) return null;
  const { state, refusal } = draft;
  const why = problemTextKey(refusal);
  const isTrouble = state !== 'saved' && state !== 'unsaved' && state !== 'saving';
  return (
    <div className="ms-auto flex min-h-11 flex-wrap items-center gap-2 text-sm">
      <p
        role="status"
        data-testid="save-state"
        data-state={state}
        className={isTrouble ? 'font-medium text-attention' : 'text-text-muted'}
      >
        {t(`markup.save.${state}`)}
        {state === 'refused' && why && ` ${t(why, { ns: 'errors' })}`}
      </p>
      {state === 'conflict' && (
        <>
          <Button size="sm" onClick={() => void store.keepMine()}>
            {t('markup.keepMine')}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void store.takeTheirs()}>
            {t('markup.takeTheirs')}
          </Button>
        </>
      )}
      {(state === 'offline' || state === 'signedOut') && (
        <Button size="sm" variant="secondary" onClick={() => void store.flush()}>
          {t('markup.saveNow')}
        </Button>
      )}
    </div>
  );
}
