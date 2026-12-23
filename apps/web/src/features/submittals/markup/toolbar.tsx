/** The tools, undo and redo, and where the drawing stands with the server. */
import { useTranslation } from 'react-i18next';
import { Button, IconButton, Toolbar } from '../../../components/ui';
import { problemTextKey } from '../../../api/problem-text';
import { RedoIcon, TOOL_ICONS, TrashIcon, UndoIcon } from './icons';
import { markActions } from './mark-actions';
import { useMarkup, type FileMarks } from './provider';
import { COLOUR } from './shapes';
import { TOOLS } from './tools';

export function MarkToolbar({ fileId }: { readonly fileId: string }) {
  const markup = useMarkup();
  const { t } = useTranslation('document-control');
  const file = markup?.files.get(fileId);
  if (!markup || !file) return null;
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
  const tools = TOOLS.filter(
    ({ tool }) => tool === 'pan' || (tool === 'comment' ? markup.canComment : canDraw),
  );
  // A reader has nothing to choose between.
  const hasTools = tools.length > 1;
  if (!hasTools && !file.store) return null;
  const selected = markup.selected?.fileId === fileId ? markup.selected.index : undefined;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-divider px-2 py-1">
      {hasTools && (
        <Toolbar label={t('markup.tools')} className="flex flex-wrap items-center gap-0.5">
          {tools.map(({ tool, key }) => {
            const name = t(`markup.tool.${tool}`);
            const isOn = markup.tool === tool;
            return (
              <IconButton
                key={tool}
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
            );
          })}
          {canDraw && (
            <>
              <span aria-hidden="true" className="mx-1 h-6 w-px bg-divider-strong" />
              <IconButton
                label={t('markup.undo')}
                title={`${t('markup.undo')} (Ctrl+Z)`}
                icon={<UndoIcon />}
                className="rtl:-scale-x-100"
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
                className="rtl:-scale-x-100"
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
                aria-disabled={selected === undefined}
                onClick={() => {
                  if (selected !== undefined) markActions(markup, fileId).remove(selected);
                }}
              />
            </>
          )}
        </Toolbar>
      )}
      <SaveState file={file} />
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
      <span
        aria-hidden="true"
        title={t('markup.yourColour')}
        className="size-3 rounded-full"
        style={{ backgroundColor: COLOUR[file.colour] }}
      />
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
