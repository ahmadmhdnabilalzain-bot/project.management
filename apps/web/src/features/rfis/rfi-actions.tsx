import type { RfiDetail } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, TextArea, type ButtonVariant } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, isOvertaken } from '../submittals/command-error';
import { DraftDialog } from './draft-dialog';
import { useRfiCommand, type RfiCommand } from './queries';
import { languageOf } from './rfi-text';

/** The order the buttons stand in, and how much each stands out. */
const BUTTONS: readonly (readonly [RfiDetail['actions'][number], ButtonVariant])[] = [
  ['issue', 'primary'],
  ['answer', 'primary'],
  ['reply', 'primary'],
  ['close', 'primary'],
  ['reopen', 'secondary'],
  ['edit', 'secondary'],
  ['requestClarification', 'secondary'],
  ['void', 'danger'],
];

/** What the server says the caller may do now. The screen offers these and guesses nothing. */
export function RfiActions({
  projectId,
  rfi,
}: {
  readonly projectId: string;
  readonly rfi: RfiDetail;
}) {
  const { t } = useTranslation('document-control');
  // The record as it was when the person was asked, so that trying again sends the same version.
  const [asking, setAsking] = useState<{ command: RfiCommand; rfi: RfiDetail }>();
  const [isEditing, setEditing] = useState(false);
  return (
    <>
      {BUTTONS.filter(([action]) => rfi.actions.includes(action)).map(([action, variant]) => (
        <Button
          key={action}
          variant={variant}
          onClick={() => {
            if (action === 'edit') setEditing(true);
            else setAsking({ command: action, rfi });
          }}
        >
          {t(`rfi.action.${action}`)}
        </Button>
      ))}
      {asking && (
        <CommandDialog
          projectId={projectId}
          {...asking}
          onClose={() => {
            setAsking(undefined);
          }}
        />
      )}
      {isEditing && (
        <DraftDialog
          projectId={projectId}
          rfi={rfi}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </>
  );
}

const TYPED = ['requestClarification', 'reply', 'answer', 'void', 'reopen'] as const;
type Typed = (typeof TYPED)[number];
const isTyped = (command: RfiCommand): command is Typed =>
  (TYPED as readonly string[]).includes(command);

function CommandDialog({
  projectId,
  command,
  rfi,
  onClose,
}: {
  readonly projectId: string;
  readonly command: RfiCommand;
  readonly rfi: RfiDetail;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const send = useRfiCommand(user, projectId);
  const form = useId();
  const timeId = useId();
  const costId = useId();
  const [text, setText] = useState('');
  const [time, setTime] = useState(false);
  const [cost, setCost] = useState(false);
  const [isTried, setTried] = useState(false);
  const typed = isTyped(command) ? command : undefined;

  const bodyOf = (): object => {
    const body = text.trim();
    if (command === 'void') return { reason: body };
    if (command === 'answer') {
      return { body, lang: languageOf(body), timeImpact: time, costImpact: cost };
    }
    return typed ? { body, lang: languageOf(body) } : {};
  };
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (typed && text.trim() === '') return;
    send.mutate({ command, rfi, body: bodyOf() }, { onSuccess: onClose });
  };
  const box = (id: string, label: string, checked: boolean, set: (value: boolean) => void) => (
    <label htmlFor={id} className="flex min-h-11 items-center gap-2">
      <input
        id={id}
        type="checkbox"
        className="size-5 accent-accent"
        checked={checked}
        onChange={(event) => {
          set(event.target.checked);
        }}
      />
      {label}
    </label>
  );

  return (
    <Dialog
      isOpen
      title={t(`rfi.dialog.${command}`)}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button
            type="submit"
            form={form}
            variant={command === 'void' ? 'danger' : 'primary'}
            isLoading={send.isPending}
            disabled={send.error !== null && isOvertaken(send.error)}
          >
            {t(`rfi.send.${command}`)}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {send.error && <CommandError error={send.error} />}
        {(command === 'issue' ||
          command === 'close' ||
          command === 'void' ||
          command === 'reopen' ||
          command === 'requestClarification') && <p>{t(`rfi.confirm.${command}`)}</p>}
        {typed && (
          <TextArea
            label={t(`rfi.input.${typed}`)}
            required
            hint={t('rfi.noMoney')}
            rows={5}
            maxLength={typed === 'void' ? 500 : 4000}
            value={text}
            error={isTried && text.trim() === '' ? t('rfi.formError.required') : undefined}
            onChange={(event) => {
              setText(event.target.value);
            }}
          />
        )}
        {command === 'answer' && (
          <>
            {box(timeId, t('rfi.timeImpact'), time, setTime)}
            {box(costId, t('rfi.costImpact'), cost, setCost)}
          </>
        )}
      </form>
    </Dialog>
  );
}
