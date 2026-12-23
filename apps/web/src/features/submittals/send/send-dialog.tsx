import { SEND_NOTE_MAX_LENGTH, type Contact, type SubmittalDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select, Skeleton, TextArea } from '../../../components/ui';
import { useCan } from '../../../shell/permissions';
import { useSignedInUser } from '../../auth/session-context';
import { CommandError } from '../command-error';
import { SUBMITTAL_PERMISSIONS } from '../permissions';
import { useSubmittalTitle } from '../submittal-text';
import { AddContact, ConfirmContact, RetireContact } from './contact-forms';
import { ContactList, type ContactStep } from './contact-list';
import { sendableFiles, type SendableFile } from './send-files';
import { useContacts, useCreateSend } from './send-queries';

interface Draft {
  readonly contactId: string;
  readonly unticked: ReadonlySet<string>;
  readonly note: string;
}

/**
 * The send, in two steps: what to send and to whom, then exactly that to read once more. The
 * contacts of the subcontractor are looked after here too.
 */
export function SendDialog({
  projectId,
  submittal,
  subcontractorId,
  onClose,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
  readonly subcontractorId: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const can = useCan();
  const contacts = useContacts(user, projectId, subcontractorId);
  const [step, setStep] = useState<ContactStep | { readonly type: 'preview' }>();
  const [draft, setDraft] = useState<Draft>({ contactId: '', unticked: new Set(), note: '' });
  const [wasAdded, setAdded] = useState(false);
  const files = sendableFiles(submittal);
  const chosen = files.filter((file) => !draft.unticked.has(file.id));
  const usable = (contacts.data ?? []).filter(
    (contact) => contact.state === 'confirmed' && !contact.addressUnreadable,
  );
  const to = usable.find((contact) => contact.id === draft.contactId);
  const back = () => {
    setStep(undefined);
  };
  const forms = { projectId, subcontractorId, onBack: back };

  if (step?.type === 'add') {
    return (
      <AddContact
        {...forms}
        onClose={onClose}
        onAdded={() => {
          setAdded(true);
          back();
        }}
      />
    );
  }
  if (step?.type === 'confirm') {
    return <ConfirmContact {...forms} contact={step.contact} onClose={onClose} />;
  }
  if (step?.type === 'retire') {
    return <RetireContact {...forms} contact={step.contact} onClose={onClose} />;
  }
  if (step?.type === 'preview' && to) {
    return (
      <Preview
        projectId={projectId}
        submittal={submittal}
        to={to}
        files={chosen}
        note={draft.note.trim()}
        onBack={back}
        onClose={onClose}
      />
    );
  }
  return (
    <Dialog
      isOpen
      title={t('submittals.send.open')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.send.cancel')}
          </Button>
          <Button
            disabled={!to || chosen.length === 0}
            onClick={() => {
              setStep({ type: 'preview' });
            }}
          >
            {t('submittals.send.preview')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {wasAdded && (
          <p role="status" className="text-sm font-medium">
            {t('submittals.send.added')}
          </p>
        )}
        {contacts.error ? (
          <ErrorState
            title={t('submittals.send.contactsFailed')}
            error={contacts.error}
            onRetry={() => void contacts.refetch()}
            headingLevel={3}
          />
        ) : contacts.data === undefined ? (
          <Skeleton />
        ) : (
          <Select
            label={t('submittals.send.to')}
            hint={usable.length === 0 ? t('submittals.send.noneConfirmed') : undefined}
            placeholder={t('submittals.send.choose')}
            value={to ? to.id : ''}
            options={usable.map((contact) => ({
              value: contact.id,
              label: `${contact.name ?? ''} · ${contact.email ?? ''}`,
            }))}
            onChange={(event) => {
              setDraft({ ...draft, contactId: event.target.value });
            }}
          />
        )}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t('submittals.send.files')}</legend>
          {files.length === 0 && (
            <p className="text-sm text-text-muted">{t('submittals.send.noFiles')}</p>
          )}
          {files.map((file) => (
            <label key={file.id} className="flex items-start gap-2 py-1">
              <input
                type="checkbox"
                className="mt-1 size-4"
                checked={!draft.unticked.has(file.id)}
                onChange={() => {
                  const unticked = new Set(draft.unticked);
                  if (!unticked.delete(file.id)) unticked.add(file.id);
                  setDraft({ ...draft, unticked });
                }}
              />
              <span className="min-w-0">
                {t(`submittals.answer.document.${file.kind}`)}
                <bdi className="block text-sm break-all text-text-muted">{file.filename}</bdi>
              </span>
            </label>
          ))}
        </fieldset>
        <TextArea
          label={t('submittals.send.note')}
          hint={t('submittals.send.noteHint')}
          maxLength={SEND_NOTE_MAX_LENGTH}
          value={draft.note}
          onChange={(event) => {
            setDraft({ ...draft, note: event.target.value });
          }}
        />
        {contacts.data && (
          <ContactList
            contacts={contacts.data}
            canManage={can(SUBMITTAL_PERMISSIONS.manageContacts)}
            onStep={(next) => {
              setAdded(false);
              setStep(next);
            }}
          />
        )}
      </div>
    </Dialog>
  );
}

function Preview({
  projectId,
  submittal,
  to,
  files,
  note,
  onBack,
  onClose,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
  readonly to: Contact;
  readonly files: readonly SendableFile[];
  readonly note: string;
  readonly onBack: () => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const title = useSubmittalTitle()(submittal);
  const send = useCreateSend(user, projectId, submittal.id);
  return (
    <Dialog
      isOpen
      title={t('submittals.send.previewTitle')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onBack}>
            {t('submittals.send.back')}
          </Button>
          <Button
            isLoading={send.isPending}
            onClick={() => {
              send.mutate(
                {
                  revisionNo: submittal.revisionNo,
                  contactId: to.id,
                  attachmentIds: files.map((file) => file.id),
                  ...(note === '' ? {} : { note }),
                },
                { onSuccess: onClose },
              );
            }}
          >
            {t('submittals.send.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p>
          <span className="block text-sm text-text-muted">{t('submittals.send.to')}</span>
          <bdi className="font-medium">{to.name}</bdi> · <bdi dir="ltr">{to.email}</bdi>
          <span className="block">
            <bdi>{to.subcontractorName}</bdi>
          </span>
        </p>
        <p>
          <bdi className="font-medium">{submittal.ref}</bdi>
          {' · '}
          {t('submittals.revisionNo', { number: submittal.revisionNo })}
          <span className="block">
            <bdi>{title}</bdi>
          </span>
        </p>
        <ul className="list-disc ps-5">
          {files.map((file) => (
            <li key={file.id}>
              <bdi className="break-all">{file.filename}</bdi>
            </li>
          ))}
        </ul>
        {note !== '' && (
          <blockquote
            dir="auto"
            className="border-s-4 border-divider-strong ps-3 break-words whitespace-pre-wrap"
          >
            {note}
          </blockquote>
        )}
        <p className="text-sm text-text-muted">{t('submittals.send.previewBody')}</p>
        {send.error && <CommandError error={send.error} />}
      </div>
    </Dialog>
  );
}
