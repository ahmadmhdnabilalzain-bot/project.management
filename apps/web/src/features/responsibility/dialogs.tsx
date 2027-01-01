import {
  RESPONSIBILITY_KINDS,
  type ResponsibilityDirectory,
  type ResponsibilityRowResponse,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextArea } from '../../components/ui';
import type { Change } from './changes';
import { FormDialog } from './form-dialog';
import { nameOf, type Names, placeOf } from './names';

const NOTE_LENGTH = 280;

interface DialogProps {
  readonly directory: ResponsibilityDirectory;
  readonly isArabic: boolean;
  readonly isSaving: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onSave: (change: Change) => void;
}

const companyOptions = (directory: ResponsibilityDirectory, isArabic: boolean, current?: string) =>
  directory.companies
    .filter((company) => company.canBeNamed || company.participantId === current)
    .map((company) => ({ value: company.participantId, label: nameOf(company, isArabic) }));

/** A new entry: its purpose, one trade or work package, optionally a zone, and the company. */
export function AddDialog({ directory, isArabic, onSave, ...state }: DialogProps) {
  const { t } = useTranslation('responsibility');
  const [kind, setKind] = useState('');
  const [work, setWork] = useState('');
  const [zone, setZone] = useState('');
  const [company, setCompany] = useState('');
  const [note, setNote] = useState('');
  const [isTried, setTried] = useState(false);
  const missing = (value: string) => (isTried && value === '' ? t('form.choose') : undefined);

  const place = placeOf(directory.locations, isArabic);
  const submit = () => {
    setTried(true);
    const purpose = RESPONSIBILITY_KINDS.find((one) => one === kind);
    const [level, id] = work.split(':');
    if (!purpose || !id || company === '') return;
    onSave({
      type: 'add',
      body: {
        kind: purpose,
        ...(level === 'trade' ? { tradeId: id } : { wbsNodeId: id }),
        ...(zone === '' ? {} : { lbsNodeId: zone }),
        responsibleParticipantId: company,
        ...(note.trim() === '' ? {} : { note: note.trim() }),
      },
    });
  };

  const chosen = <T extends { readonly canBeChosen: boolean }>(items: readonly T[]) =>
    items.filter((item) => item.canBeChosen);

  return (
    <FormDialog {...state} title={t('add.title')} submitLabel={t('add.submit')} onSubmit={submit}>
      <Select
        label={t('field.kind')}
        required
        placeholder={t('form.none')}
        value={kind}
        error={missing(kind)}
        options={RESPONSIBILITY_KINDS.map((value) => ({ value, label: t(`kind.${value}`) }))}
        onChange={(event) => {
          setKind(event.target.value);
        }}
      />
      <Select
        label={t('field.work')}
        required
        placeholder={t('form.none')}
        value={work}
        error={missing(work)}
        options={[
          ...chosen(directory.trades).map((trade) => ({
            value: `trade:${trade.id}`,
            label: t('option.trade', { name: nameOf(trade, isArabic) }),
          })),
          ...chosen(directory.packages).map((item) => ({
            value: `package:${item.id}`,
            label: t('option.package', { name: nameOf(item, isArabic) }),
          })),
        ]}
        onChange={(event) => {
          setWork(event.target.value);
        }}
      />
      <Select
        label={t('field.zone')}
        placeholder={t('option.anyZone')}
        value={zone}
        options={chosen(directory.locations).map((location) => ({
          value: location.id,
          label: place(location.id) ?? nameOf(location, isArabic),
        }))}
        onChange={(event) => {
          setZone(event.target.value);
        }}
      />
      <Select
        label={t('field.company')}
        required
        placeholder={t('form.none')}
        value={company}
        error={missing(company)}
        options={companyOptions(directory, isArabic)}
        onChange={(event) => {
          setCompany(event.target.value);
        }}
      />
      <TextArea
        label={t('field.note')}
        hint={t('field.noteHint')}
        maxLength={NOTE_LENGTH}
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
    </FormDialog>
  );
}

interface RowDialogProps extends DialogProps {
  readonly row: ResponsibilityRowResponse;
  readonly names: Names;
}

/** The company and the note of an entry; what it is about is never changed. */
export function ChangeDialog({
  row,
  names,
  directory,
  isArabic,
  onSave,
  ...state
}: RowDialogProps) {
  const { t } = useTranslation('responsibility');
  const [company, setCompany] = useState(row.responsibleParticipantId);
  const [note, setNote] = useState(row.note ?? '');

  const submit = () => {
    const words = note.trim();
    const body = {
      ...(company === row.responsibleParticipantId ? {} : { responsibleParticipantId: company }),
      ...(words === (row.note ?? '') ? {} : { note: words === '' ? null : words }),
    };
    if (Object.keys(body).length === 0) {
      state.onClose();
      return;
    }
    onSave({ type: 'edit', rowId: row.id, rowVersion: row.rowVersion, body });
  };

  return (
    <FormDialog
      {...state}
      title={t('change.title', { work: names.work(row) })}
      submitLabel={t('change.submit')}
      onSubmit={submit}
    >
      <Select
        label={t('field.company')}
        required
        value={company}
        options={companyOptions(directory, isArabic, row.responsibleParticipantId)}
        onChange={(event) => {
          setCompany(event.target.value);
        }}
      />
      <TextArea
        label={t('field.note')}
        hint={t('field.noteHint')}
        maxLength={NOTE_LENGTH}
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
    </FormDialog>
  );
}

/** Retiring keeps the entry on record, with the reason. */
export function RetireDialog({
  row,
  names,
  onSave,
  isSaving,
  error,
  onClose,
}: Omit<RowDialogProps, 'directory' | 'isArabic'>) {
  const { t } = useTranslation('responsibility');
  const [reason, setReason] = useState('');
  const [isTried, setTried] = useState(false);

  const submit = () => {
    setTried(true);
    if (reason.trim() === '') return;
    onSave({ type: 'retire', rowId: row.id, rowVersion: row.rowVersion, reason: reason.trim() });
  };

  return (
    <FormDialog
      isSaving={isSaving}
      error={error}
      onClose={onClose}
      title={t('retire.title', { work: names.work(row) })}
      submitLabel={t('retire.submit')}
      onSubmit={submit}
    >
      <TextArea
        label={t('field.reason')}
        required
        maxLength={NOTE_LENGTH}
        value={reason}
        error={isTried && reason.trim() === '' ? t('form.reason') : undefined}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </FormDialog>
  );
}
