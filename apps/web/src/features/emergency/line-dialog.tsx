import {
  EMERGENCY_PHONE_BASES,
  type EmergencyEntryView,
  type EmergencyKind,
  type EmergencyPlanView,
  type EmergencyTarget,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { DialogFrame, type SavingProps } from './dialog-frame';
import { dialled, orNull, PHONE_INPUT_PATTERN } from './form-values';
import type { TreeChange } from './queries';
import { written } from './words';

const KINDS = ['position', 'named_contact', 'external'] as const;

interface Props extends SavingProps {
  readonly emergencyKind: EmergencyKind;
  readonly entry?: EmergencyEntryView | undefined;
  readonly view: EmergencyPlanView;
  readonly isArabic: boolean;
  readonly onSave: (change: TreeChange) => void;
}

function useLineFields(entry: EmergencyEntryView | undefined) {
  const [fields, setFields] = useState({
    kind: entry?.entryKind ?? 'position',
    labelEn: entry?.labelEn ?? '',
    labelAr: entry?.labelAr ?? '',
    instructionEn: entry?.instructionEn ?? '',
    instructionAr: entry?.instructionAr ?? '',
    positionId: entry?.positionId ?? '',
    participantId: entry?.participantId ?? '',
    contactName: entry?.entryKind === 'named_contact' ? (entry.name ?? '') : '',
    externalId: entry?.externalId ?? '',
    phone: entry?.entryKind === 'external' ? '' : (entry?.phone ?? ''),
    phoneBasis: entry?.phoneBasis ?? 'site_issued',
  });
  const [showName, setShowName] = useState(entry?.showNameOnKiosk ?? false);
  /** The props of one text field or list. */
  const bind = (name: keyof typeof fields) => ({
    value: fields[name],
    onChange: (event: { target: { value: string } }) => {
      const { value } = event.target;
      setFields((before) => ({ ...before, [name]: value }));
    },
  });
  return { fields, bind, showName, setShowName };
}

const target = (fields: ReturnType<typeof useLineFields>['fields']): EmergencyTarget => {
  if (fields.kind === 'external') return { entryKind: 'external', externalId: fields.externalId };
  const own = { phone: dialled(fields.phone), phoneBasis: fields.phoneBasis };
  return fields.kind === 'position'
    ? { entryKind: 'position', positionId: fields.positionId, ...own }
    : {
        entryKind: 'named_contact',
        participantId: fields.participantId,
        contactName: fields.contactName.trim(),
        ...own,
      };
};

/** Adds a line to one call list, or changes the one given. */
export function LineDialog({ emergencyKind, entry, view, isArabic, onSave, ...saving }: Props) {
  const { t } = useTranslation('emergency');
  const { fields, bind, showName, setShowName } = useLineFields(entry);
  const submit = () => {
    const body = {
      labelEn: orNull(fields.labelEn),
      labelAr: orNull(fields.labelAr),
      instructionEn: orNull(fields.instructionEn),
      instructionAr: orNull(fields.instructionAr),
      showNameOnKiosk: fields.kind !== 'external' && showName,
      target: target(fields),
    };
    onSave(
      entry
        ? { kind: 'changeLine', entryId: entry.id, rowVersion: entry.rowVersion, body }
        : { kind: 'addLine', body: { ...body, emergencyKind } },
    );
  };
  return (
    <DialogFrame
      title={t(entry ? 'editLine' : 'addLineTo', { kind: t(`kind.${emergencyKind}`) })}
      onSubmit={submit}
      {...saving}
    >
      <TextField
        label={t('labelEn')}
        dir="ltr"
        maxLength={80}
        required={!fields.labelAr.trim()}
        {...bind('labelEn')}
      />
      <TextField label={t('labelAr')} dir="rtl" lang="ar" maxLength={80} {...bind('labelAr')} />
      <Select
        label={t('calls')}
        options={KINDS.map((value) => ({ value, label: t(`target.${value}`) }))}
        {...bind('kind')}
      />
      {fields.kind === 'position' && (
        <Select
          label={t('seat')}
          hint={view.choices.seats.length === 0 ? t('noSeats') : undefined}
          required
          placeholder={t('choose')}
          options={view.choices.seats.map((seat) => ({
            value: seat.id,
            label: [
              written(isArabic, seat.titleEn, seat.titleAr).text,
              written(isArabic, seat.companyEn, seat.companyAr).text,
              seat.holder ?? t('flag.vacant'),
            ].join(' · '),
          }))}
          {...bind('positionId')}
        />
      )}
      {fields.kind === 'named_contact' && (
        <>
          <Select
            label={t('company')}
            required
            placeholder={t('choose')}
            options={view.choices.companies.map((company) => ({
              value: company.participantId,
              label: written(isArabic, company.nameEn, company.nameAr).text,
            }))}
            {...bind('participantId')}
          />
          <TextField label={t('contactName')} required maxLength={80} {...bind('contactName')} />
        </>
      )}
      {fields.kind === 'external' ? (
        <Select
          label={t('service')}
          required
          placeholder={t('choose')}
          options={view.externals.map((service) => ({
            value: service.id,
            label: `${written(isArabic, service.labelEn, service.labelAr).text} · ${service.phone}`,
          }))}
          {...bind('externalId')}
        />
      ) : (
        <>
          <TextField
            label={t('phone')}
            hint={t('phoneHint')}
            type="tel"
            dir="ltr"
            required
            pattern={PHONE_INPUT_PATTERN}
            {...bind('phone')}
          />
          <Select
            label={t('phoneBasis')}
            options={EMERGENCY_PHONE_BASES.map((value) => ({
              value,
              label: t(`basis.${value}`),
            }))}
            {...bind('phoneBasis')}
          />
        </>
      )}
      {fields.kind !== 'external' && (
        <label className="flex min-h-11 cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            className="size-5 shrink-0 accent-accent"
            checked={showName}
            onChange={(event) => {
              setShowName(event.target.checked);
            }}
          />
          <span>{t('showName')}</span>
        </label>
      )}
      <TextField label={t('instructionEn')} dir="ltr" maxLength={160} {...bind('instructionEn')} />
      <TextField
        label={t('instructionAr')}
        dir="rtl"
        lang="ar"
        maxLength={160}
        {...bind('instructionAr')}
      />
    </DialogFrame>
  );
}
