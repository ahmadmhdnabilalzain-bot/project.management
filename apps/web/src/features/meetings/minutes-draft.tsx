import { MINUTE_ITEM_KINDS, PROBLEM_CODES, type MeetingMinutesResponse } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Dialog } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, isOvertaken } from './command-error';
import { blankItem, type Draft, formOf, inputOf, type ItemForm, missingOf } from './draft-model';
import { MinuteItemForm } from './minute-item-form';
import { useMinutesChange } from './minutes-queries';

/** Refusals that name the item and what is wrong with it: the server's sentence is shown. */
const NAMES_THE_ITEM: readonly string[] = [
  PROBLEM_CODES.actionOwnerInvalid,
  PROBLEM_CODES.minutesInvalid,
];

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
    change.reset();
    setTyped({ version, items: next });
  };
  const isComplete = items.every((item) => missingOf(item).length === 0);
  const send = (command: 'save' | 'issue') => {
    setChecked(true);
    if (!isComplete) return;
    change.mutate(
      { command, version, items: items.map(inputOf) },
      {
        onSuccess: () => {
          setTyped(undefined);
          setChecked(false);
        },
        onSettled: () => {
          setAsking(false);
        },
      },
    );
  };
  const refusal =
    change.error instanceof ApiError && NAMES_THE_ITEM.includes(change.error.code ?? '')
      ? change.error.problem?.detail
      : undefined;

  return (
    <section aria-label={t('minutes.draft')} className="flex flex-col gap-3">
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
            edit(items.filter((old) => old.key !== item.key));
          }}
        />
      ))}
      <div className="flex flex-wrap gap-2 border-t border-divider pt-4">
        {MINUTE_ITEM_KINDS.map((kind) => (
          <Button
            key={kind}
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
