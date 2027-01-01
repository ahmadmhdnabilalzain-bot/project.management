import { CONTACT_NAME_MAX_LENGTH, type Contact } from '@pm/contracts';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, TextField, type ButtonVariant } from '../../../components/ui';
import { useSignedInUser } from '../../auth/session-context';
import { CommandError } from '../command-error';
import { useContactChange, type ContactChange } from './send-queries';

interface FormProps {
  readonly projectId: string;
  readonly subcontractorId: string;
  /** The send that this step interrupts holds entries. */
  readonly hasEntries: boolean;
  readonly onBack: () => void;
  readonly onClose: () => void;
}

/** One change of a contact: the dialog asks, sends it, and says why it was refused. */
function ContactDialog({
  projectId,
  subcontractorId,
  hasEntries,
  onBack,
  onClose,
  onDone = onBack,
  title,
  action,
  variant,
  change,
  children,
}: FormProps & {
  readonly onDone?: () => void;
  readonly title: string;
  readonly action: string;
  readonly variant?: ButtonVariant;
  /** Null while something is still missing. */
  readonly change: ContactChange | null;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const run = useContactChange(user, projectId, subcontractorId);
  const formId = useId();
  return (
    <Dialog
      isOpen
      title={title}
      onClose={onClose}
      hasEntries={hasEntries}
      footer={
        <>
          <Button
            variant="secondary"
            onClick={onBack}
            {...(change?.type === 'retire' ? { 'data-autofocus': true } : {})}
          >
            {t('submittals.send.back')}
          </Button>
          <Button
            type="submit"
            form={formId}
            {...(variant === undefined ? {} : { variant })}
            disabled={change === null}
            isLoading={run.isPending}
          >
            {action}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (change) run.mutate(change, { onSuccess: onDone });
        }}
      >
        {children}
        {run.error && <CommandError error={run.error} />}
      </form>
    </Dialog>
  );
}

export function AddContact({ onAdded, ...props }: FormProps & { readonly onAdded: () => void }) {
  const { t } = useTranslation('document-control');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const isComplete = name.trim() !== '' && email.trim() !== '';
  return (
    <ContactDialog
      {...props}
      onDone={onAdded}
      title={t('submittals.send.add')}
      action={t('submittals.send.addConfirm')}
      change={
        isComplete
          ? {
              type: 'add',
              body: {
                subcontractorOrganisationId: props.subcontractorId,
                name: name.trim(),
                email: email.trim(),
              },
            }
          : null
      }
    >
      <p className="text-sm text-text-muted">{t('submittals.send.addBody')}</p>
      <TextField
        data-autofocus
        label={t('submittals.send.name')}
        maxLength={CONTACT_NAME_MAX_LENGTH}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <TextField
        type="email"
        dir="ltr"
        label={t('submittals.send.email')}
        value={email}
        onChange={(event) => {
          setEmail(event.target.value);
        }}
      />
    </ContactDialog>
  );
}

export function ConfirmContact({ contact, ...props }: FormProps & { readonly contact: Contact }) {
  const { t } = useTranslation('document-control');
  const [email, setEmail] = useState('');
  return (
    <ContactDialog
      {...props}
      title={t('submittals.send.confirmOf', { name: contact.name })}
      action={t('submittals.send.confirmContact')}
      change={email.trim() === '' ? null : { type: 'confirm', contact, email: email.trim() }}
    >
      <p className="text-sm text-text-muted">
        {t('submittals.send.confirmBody', { name: contact.addedByName })}
      </p>
      <TextField
        data-autofocus
        type="email"
        dir="ltr"
        autoComplete="off"
        label={t('submittals.send.email')}
        value={email}
        onChange={(event) => {
          setEmail(event.target.value);
        }}
      />
    </ContactDialog>
  );
}

export function RetireContact({ contact, ...props }: FormProps & { readonly contact: Contact }) {
  const { t } = useTranslation('document-control');
  return (
    <ContactDialog
      {...props}
      variant="danger"
      title={t('submittals.send.retireOf', { name: contact.name })}
      action={t('submittals.send.retireConfirm')}
      change={{ type: 'retire', contact }}
    >
      <p>{t('submittals.send.retireBody')}</p>
    </ContactDialog>
  );
}
