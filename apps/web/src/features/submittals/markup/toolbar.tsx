/** The tools, undo and redo, and where the drawing stands with the server. */
import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, IconButton, MoreIcon, Toolbar, useDismissible } from '../../../components/ui';
import { problemTextKey } from '../../../api/problem-text';
import { RedoIcon, TOOL_ICONS, TrashIcon, UndoIcon } from './icons';
import { Conflict, LeftBehind } from './save-trouble';
import { markActions } from './mark-actions';
import { useSubmittalTitle } from '../submittal-text';
import { fitTools, useBarWidth } from './fit-tools';
import { useMarkHost, type FileMarks, type MarkHost, type SeenLayer } from './host';
import { useMarkup } from './provider';
import { COLOUR } from './shapes';
import { TOOLS, type Tool } from './tools';

const Divider = () => <span aria-hidden="true" className="mx-1 h-6 w-px bg-divider-strong" />;

export function MarkToolbar({ fileId }: { readonly fileId: string }) {
  const markup = useMarkHost();
  const { t } = useTranslation('document-control');
  const { mark, width } = useBarWidth();
  const file = markup?.files.get(fileId);
  if (!markup || !file || file.hasFailed) return null;
  const canDraw = markup.canDraw(fileId);
  const offered = TOOLS.map((entry) => entry.tool).filter(
    (tool) => tool === 'pan' || (tool === 'comment' ? markup.canComment : canDraw),
  );
  // A reader has nothing to choose between.
  if (offered.length < 2) return null;
  const selected = markup.selected?.fileId === fileId ? markup.selected.index : undefined;
  const { inBar, underMore, hasHistory } = fitTools(offered, canDraw, width);

  const history = [
    {
      key: 'redo',
      title: `${t('markup.redo')} (Ctrl+Shift+Z)`,
      icon: <RedoIcon />,
      isOff: !file.draft?.canRedo,
      mirrors: true,
      run: () => {
        markup.select(undefined);
        file.store?.redo();
      },
    },
    {
      key: 'delete',
      title: `${t('markup.delete')} (Delete)`,
      icon: <TrashIcon />,
      isOff: selected === undefined,
      mirrors: false,
      run: () => {
        if (selected !== undefined) markActions(markup, fileId).remove(selected);
      },
    },
  ] as const;

  return (
    <Toolbar
      label={t('markup.tools')}
      className="flex items-center gap-0.5 rounded-control border border-divider-strong bg-surface p-px shadow-elev-1"
    >
      <span ref={mark} hidden />
      {inBar.map((tool) => (
        <Fragment key={tool}>
          {tool === 'pen' && <Divider />}
          <ToolButton markup={markup} tool={tool} />
        </Fragment>
      ))}
      {canDraw && (
        <>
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
          {hasHistory &&
            history.map((action) => (
              <IconButton
                key={action.key}
                label={t(`markup.${action.key}`)}
                title={action.title}
                icon={action.icon}
                className={`border-transparent ${action.mirrors ? 'rtl:-scale-x-100' : ''}`}
                aria-disabled={action.isOff}
                onClick={action.run}
              />
            ))}
        </>
      )}
      {underMore.length > 0 && (
        <MoreTools markup={markup} tools={underMore} actions={hasHistory ? [] : history} />
      )}
    </Toolbar>
  );
}

const ON = 'border-accent bg-accent-soft text-accent-text';

function ToolButton({
  markup,
  tool,
  onChosen,
}: {
  readonly markup: MarkHost;
  readonly tool: Tool;
  readonly onChosen?: () => void;
}) {
  const { t } = useTranslation('document-control');
  const name = t(`markup.tool.${tool}`);
  const key = TOOLS.find((entry) => entry.tool === tool)?.key ?? '';
  const isOn = markup.tool === tool;
  return (
    <IconButton
      label={name}
      title={`${name} (${key.toUpperCase()})`}
      aria-pressed={isOn}
      aria-keyshortcuts={key}
      icon={TOOL_ICONS[tool]}
      className={isOn ? ON : 'border-transparent'}
      onClick={() => {
        markup.setTool(tool);
        onChosen?.();
      }}
    />
  );
}

/** What has no room in the bar. The button shows the tool in hand when it is one of these. */
function MoreTools({
  markup,
  tools,
  actions,
}: {
  readonly markup: MarkHost;
  readonly tools: readonly Tool[];
  readonly actions: readonly {
    readonly key: 'redo' | 'delete';
    readonly title: string;
    readonly icon: ReactNode;
    readonly isOff: boolean;
    readonly run: () => void;
  }[];
}) {
  const { t } = useTranslation('document-control');
  const { isOpen, toggle, close, containerRef, triggerRef } = useDismissible();
  const held = tools.includes(markup.tool) ? markup.tool : undefined;
  return (
    <div ref={containerRef} className="relative">
      <IconButton
        ref={triggerRef}
        label={t('markup.moreTools')}
        title={t('markup.moreTools')}
        aria-expanded={isOpen}
        icon={held ? TOOL_ICONS[held] : <MoreIcon />}
        className={held ? ON : 'border-transparent'}
        onClick={toggle}
      />
      {isOpen && (
        <div className="absolute start-0 z-20 mt-1 flex w-max gap-0.5 rounded-card border border-card-line bg-raised p-1 shadow-elev-3">
          {tools.map((tool) => (
            <ToolButton key={tool} markup={markup} tool={tool} onChosen={close} />
          ))}
          {actions.map((action) => (
            <IconButton
              key={action.key}
              label={t(`markup.${action.key}`)}
              title={action.title}
              icon={action.icon}
              className="border-transparent"
              aria-disabled={action.isOff}
              onClick={action.run}
            />
          ))}
        </div>
      )}
    </div>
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
export function SaveState({
  file,
  closedText,
}: {
  readonly file: FileMarks<SeenLayer>;
  /** Why nothing can be saved any more, where it is not a review step that was taken away. */
  readonly closedText?: string;
}) {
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
        {state === 'closed' && closedText !== undefined ? closedText : t(`markup.save.${state}`)}
        {state === 'refused' && why && ` ${t(why, { ns: 'errors' })}`}
      </p>
      {state === 'conflict' && <Conflict store={store} />}
      {state === 'closed' && store.isDirty() && (
        <LeftBehind store={store} marks={draft.annotations} />
      )}
      {(state === 'offline' || state === 'signedOut') && (
        <Button size="sm" variant="secondary" onClick={() => void store.flush()}>
          {t('markup.saveNow')}
        </Button>
      )}
    </div>
  );
}
