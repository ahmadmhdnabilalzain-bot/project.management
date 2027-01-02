import { MINUTE_ITEM_KINDS, type MeetingMinutesResponse } from '@pm/contracts';
import { useLayoutEffect, useRef, useState } from 'react';
import { useBlocker } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Button, Dialog } from '../../components/ui';
import { DiscardQuestion } from '../../components/ui/discard-question';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, isOvertaken } from './command-error';
import { blankItem, type Draft, formOf, inputOf, type ItemForm, missingOf } from './draft-model';
import { MinuteItemForm } from './minute-item-form';
import { useRefusalSentence } from './refusal-sentence';
import { useMinutesChange } from './minutes-queries';

/** Refusals that name the item and what is wrong with it: the server's sentence is shown. */
export function MinutesDraft({
  projectId,
  meetingId,
  draft,
  actions,
}: {
  readonly projectId: string;
  readonly meetingId: string;
  readonly draft: Draft;
  readonly actions: MeetingMinutesResponse['actions'];
}) {
  const { t } = useTranslation('meetings');
  const user = useSignedInUser();
  const change = useMinutesChange(user, projectId, meetingId);
  // What was typed, over the version it was typed on: a colleague's save is not overwritten.
  const [typed, setTyped] = useState<{ readonly version: number; readonly items: ItemForm[] }>();
  const [isChecked, setChecked] = useState(false);
  const [isAsking, setAsking] = useState(false);
  const items = typed?.items ?? draft.items.map(formOf);
  const version = typed?.version ?? draft.rowVersion;
  const edit = (next: ItemForm[]) => {
    // A change that is on its way keeps its answer.
    if (!change.isPending) change.reset();
    setTyped((held) => ({ version: held?.version ?? draft.rowVersion, items: next }));
  };
  const isComplete = items.every((item) => missingOf(item).length === 0);
  const send = (command: 'save' | 'issue') => {
    setChecked(true);
    if (!isComplete) return;
    const sent = items;
    change.mutate(
      {
        command,
        version,
        items: sent.map(inputOf),
        onSaved: (saved) => {
          setTyped((held) => held && { ...held, version: saved });
        },
      },
      {
        onSuccess: () => {
          // What was typed while it was on its way is still to be saved.
          setTyped((held) => (held?.items === sent ? undefined : held));
          setChecked(false);
        },
        onSettled: () => {
          setAsking(false);
        },
      },
    );
  };
  // Leaving the page, or the browser, asks first while something is not saved.
  const isUnsaved = typed !== undefined;
  const leaving = useBlocker({
    shouldBlockFn: () => isUnsaved,
    enableBeforeUnload: () => isUnsaved,
    withResolver: true,
  });
  const refusal = useRefusalSentence(change.error);
  // A removed item takes the focus with it: it goes to the item now in its place.
  const list = useRef<HTMLElement>(null);
  const removedAt = useRef<number>(undefined);
  useLayoutEffect(() => {
    const at = removedAt.current;
    if (at === undefined) return;
    removedAt.current = undefined;
    const left = list.current?.querySelectorAll('[data-minute-item]') ?? [];
    const next = left[Math.min(at, left.length - 1)] ?? list.current?.querySelector('[data-add]');
    next?.querySelector<HTMLElement>('select')?.focus();
    if (next instanceof HTMLButtonElement) next.focus();
  });

  return (
    <section ref={list} aria-label={t('minutes.draft')} className="flex flex-col gap-3">
      <p className="text-text-muted">{t('minutes.draftHint')}</p>
      {items.map((item, at) => (
        <MinuteItemForm
          key={item.key}
          number={at + 1}
          item={item}
          draft={draft}
          isChecked={isChecked}
          onChange={(next) => {
            edit(items.map((old) => (old.key === next.key ? next : old)));
          }}
          onRemove={() => {
            removedAt.current = at;
            edit(items.filter((old) => old.key !== item.key));
          }}
        />
      ))}
      <div className="flex flex-wrap gap-2 border-t border-divider pt-4">
        {MINUTE_ITEM_KINDS.map((kind) => (
          <Button
            key={kind}
            data-add
            variant="secondary"
            onClick={() => {
              edit([...items, blankItem(kind, crypto.randomUUID())]);
            }}
          >
            {t(`minutes.add.${kind}`)}
          </Button>
        ))}
      </div>
      {refusal && (
        <p role="alert" className="rounded-card border border-critical-line bg-critical-tint p-3">
          <bdi>{refusal}</bdi>
        </p>
      )}
      {change.error && !refusal && <CommandError error={change.error} />}
      {isChecked && !isComplete && <p role="alert">{t('minutes.incomplete')}</p>}
      <div className="flex flex-wrap items-center gap-3">
        {actions.includes('issue') && (
          <Button
            onClick={() => {
              setChecked(true);
              if (isComplete) setAsking(true);
            }}
            disabled={items.length === 0}
          >
            {t('minutes.issue')}
          </Button>
        )}
        <Button
          variant="secondary"
          disabled={typed === undefined || isOvertaken(change.error)}
          isLoading={change.isPending && !isAsking}
          onClick={() => {
            send('save');
          }}
        >
          {t('minutes.save')}
        </Button>
        <p role="status" className="text-sm text-text-muted">
          {t(typed ? 'minutes.unsaved' : 'minutes.saved')}
        </p>
      </div>
      {leaving.status === 'blocked' && (
        <Dialog isOpen title={t('minutes.unsaved')} onClose={leaving.reset}>
          <DiscardQuestion onKeep={leaving.reset} onDiscard={leaving.proceed} />
        </Dialog>
      )}
      {isAsking && (
        <Dialog
          isOpen
          title={t('minutes.issue')}
          description={t('minutes.issueConfirm')}
          onClose={() => {
            setAsking(false);
          }}
          footer={
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setAsking(false);
                }}
              >
                {t('dismiss')}
              </Button>
              <Button
                isLoading={change.isPending}
                onClick={() => {
                  send('issue');
                }}
              >
                {t('minutes.issue')}
              </Button>
            </>
          }
        >
          {null}
        </Dialog>
      )}
    </section>
  );
}
