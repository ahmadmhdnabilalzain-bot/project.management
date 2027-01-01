/** The small forms of a report's steps: a note, the proposed action, and the check of the repair. */
import {
  NCR_DISPOSITIONS,
  NCR_MIN_NARRATIVE,
  NCR_ROOT_CAUSES,
  type NcrDetail,
  type NcrDisposition,
  type NcrResponseRequest,
  type NcrRootCause,
} from '@pm/contracts';
import { useId, useState, type ReactNode, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea, TextField } from '../../components/ui';
import { CommandError } from './command-error';

interface StepDialogProps {
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
}

/** A dialog with one form, its save button and the refusal under it. */
export function StepDialog({
  title,
  saveLabel,
  isBusy,
  error,
  onClose,
  onSubmit,
  children,
}: StepDialogProps & {
  readonly title: string;
  readonly saveLabel: string;
  readonly onSubmit: () => void;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation('defects');
  const form = useId();
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('form.close')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy}>
            {saveLabel}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={submit} className="flex flex-col gap-3" noValidate>
        {children}
      </form>
      <CommandError error={error} />
    </Dialog>
  );
}

export function NoteDialog({
  title,
  label,
  saveLabel,
  onSave,
  ...dialog
}: StepDialogProps & {
  readonly title: string;
  readonly label: string;
  readonly saveLabel: string;
  readonly onSave: (note: string) => void;
}) {
  const { t } = useTranslation('defects');
  const [note, setNote] = useState('');
  const [isTried, setTried] = useState(false);
  return (
    <StepDialog
      {...dialog}
      title={title}
      saveLabel={saveLabel}
      onSubmit={() => {
        setTried(true);
        if (note.trim() !== '') onSave(note.trim());
      }}
    >
      <TextArea
        label={label}
        value={note}
        error={isTried && note.trim() === '' ? t('form.required') : undefined}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
    </StepDialog>
  );
}

export function RespondDialog({
  onSave,
  ...dialog
}: StepDialogProps & { readonly onSave: (body: NcrResponseRequest) => void }) {
  const { t, i18n } = useTranslation('defects');
  const [cause, setCause] = useState<NcrRootCause>();
  const [disposition, setDisposition] = useState<NcrDisposition>();
  const [texts, setTexts] = useState({ narrative: '', corrective: '', preventive: '', dueOn: '' });
  const [isTried, setTried] = useState(false);
  const set = (field: keyof typeof texts) => (event: { target: { value: string } }) => {
    const { value } = event.target;
    setTexts((now) => ({ ...now, [field]: value }));
  };
  const required = (isEmpty: boolean) => (isTried && isEmpty ? t('form.required') : undefined);
  const isShort = texts.narrative.trim().length < NCR_MIN_NARRATIVE;

  return (
    <StepDialog
      {...dialog}
      title={t('respond.title')}
      saveLabel={t('respond.save')}
      onSubmit={() => {
        setTried(true);
        const { narrative, corrective, preventive, dueOn } = texts;
        const filled = [corrective, preventive, dueOn].every((text) => text.trim() !== '');
        if (!cause || !disposition || isShort || !filled) return;
        onSave({
          rootCauseCategory: cause,
          rootCauseNarrative: narrative.trim(),
          proposedDisposition: disposition,
          correctiveAction: corrective.trim(),
          preventiveAction: preventive.trim(),
          actionDueOn: dueOn,
          lang: i18n.resolvedLanguage === 'ar' ? 'ar' : 'en',
        });
      }}
    >
      <Select
        label={t('respond.cause')}
        value={cause ?? ''}
        error={required(!cause)}
        placeholder={t('form.choose')}
        options={NCR_ROOT_CAUSES.map((value) => ({ value, label: t(`ncr.rootCause.${value}`) }))}
        onChange={(event) => {
          setCause(NCR_ROOT_CAUSES.find((value) => value === event.target.value));
        }}
      />
      <TextArea
        label={t('respond.narrative')}
        value={texts.narrative}
        error={isTried && isShort ? t('respond.tooShort', { count: NCR_MIN_NARRATIVE }) : undefined}
        onChange={set('narrative')}
      />
      <Select
        label={t('respond.disposition')}
        value={disposition ?? ''}
        error={required(!disposition)}
        placeholder={t('form.choose')}
        options={NCR_DISPOSITIONS.map((value) => ({
          value,
          label: t(`ncr.disposition.${value}`),
        }))}
        onChange={(event) => {
          setDisposition(NCR_DISPOSITIONS.find((value) => value === event.target.value));
        }}
      />
      <TextArea
        label={t('respond.corrective')}
        value={texts.corrective}
        error={required(texts.corrective.trim() === '')}
        onChange={set('corrective')}
      />
      <TextArea
        label={t('respond.preventive')}
        value={texts.preventive}
        error={required(texts.preventive.trim() === '')}
        onChange={set('preventive')}
      />
      <TextField
        label={t('respond.dueOn')}
        type="date"
        value={texts.dueOn}
        error={required(texts.dueOn === '')}
        onChange={set('dueOn')}
      />
    </StepDialog>
  );
}

export function ReinspectionDialog({
  options,
  onSave,
  ...dialog
}: StepDialogProps & {
  readonly options: NcrDetail['reinspectionOptions'];
  readonly onSave: (inspectionRequestId: string) => void;
}) {
  const { t } = useTranslation('defects');
  const [requestId, setRequest] = useState('');
  const [isTried, setTried] = useState(false);
  return (
    <StepDialog
      {...dialog}
      title={t('reinspection.title')}
      saveLabel={t('reinspection.save')}
      onSubmit={() => {
        setTried(true);
        if (requestId !== '') onSave(requestId);
      }}
    >
      <Select
        label={t('reinspection.request')}
        hint={t(options.length === 0 ? 'reinspection.none' : 'reinspection.hint')}
        value={requestId}
        error={isTried && requestId === '' ? t('form.required') : undefined}
        placeholder={t('form.choose')}
        options={options.map((one) => ({ value: one.id, label: one.ref }))}
        onChange={(event) => {
          setRequest(event.target.value);
        }}
      />
    </StepDialog>
  );
}
