import {
  EMERGENCY_SERVICE_KINDS,
  EMERGENCY_VERIFICATIONS,
  type EmergencyExternalView,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { DialogFrame, type SavingProps } from './dialog-frame';
import { dialled, orNull, PHONE_INPUT_PATTERN } from './form-values';
import type { TreeChange } from './queries';

interface Props extends SavingProps {
  readonly service?: EmergencyExternalView | undefined;
  readonly onSave: (change: TreeChange) => void;
}

/** Records a hospital, a utility line or another outside service, or changes the one given. */
export function ServiceDialog({ service, onSave, ...saving }: Props) {
  const { t } = useTranslation('emergency');
  const [fields, setFields] = useState({
    serviceKind: service?.serviceKind ?? 'hospital',
    labelEn: service?.labelEn ?? '',
    labelAr: service?.labelAr ?? '',
    phone: service?.phone ?? '',
    addressEn: service?.addressEn ?? '',
    addressAr: service?.addressAr ?? '',
    sourceUrl: service?.sourceUrl ?? '',
    sourceCheckedOn: service?.sourceCheckedOn ?? '',
    verification: service?.verification ?? 'unverified',
  });
  const bind = (name: keyof typeof fields) => ({
    value: fields[name],
    onChange: (event: { target: { value: string } }) => {
      const { value } = event.target;
      setFields((before) => ({ ...before, [name]: value }));
    },
  });
  /** A changed number has not been checked against any source. */
  const changePhone = (event: { target: { value: string } }) => {
    const phone = event.target.value;
    setFields((before) => {
      if (!service || dialled(phone) === dialled(before.phone)) return { ...before, phone };
      const isSame = dialled(phone) === service.phone;
      return {
        ...before,
        phone,
        verification: isSame ? service.verification : 'unverified',
        sourceCheckedOn: isSame ? (service.sourceCheckedOn ?? '') : '',
      };
    });
  };
  // A line that points at a public number keeps pointing at it: the number is the product's.
  const publicCode = service?.publicNumberCode ?? null;
  const isVerified = fields.verification === 'verified';
  const submit = () => {
    const body = {
      serviceKind: fields.serviceKind,
      labelEn: orNull(fields.labelEn),
      labelAr: orNull(fields.labelAr),
      publicNumberCode: publicCode,
      phone: publicCode ? null : dialled(fields.phone),
      addressEn: orNull(fields.addressEn),
      addressAr: orNull(fields.addressAr),
      sourceUrl: orNull(fields.sourceUrl),
      sourceCheckedOn: orNull(fields.sourceCheckedOn),
      verification: fields.verification,
    };
    onSave(
      service
        ? { kind: 'changeService', contactId: service.id, rowVersion: service.rowVersion, body }
        : { kind: 'addService', body },
    );
  };
  return (
    <DialogFrame title={t(service ? 'editService' : 'addService')} onSubmit={submit} {...saving}>
      <Select
        label={t('serviceKind')}
        options={EMERGENCY_SERVICE_KINDS.map((value) => ({
          value,
          label: t(`serviceKindName.${value}`),
        }))}
        {...bind('serviceKind')}
      />
      <TextField
        label={t('labelEn')}
        dir="ltr"
        maxLength={80}
        required={!fields.labelAr.trim()}
        {...bind('labelEn')}
      />
      <TextField label={t('labelAr')} dir="rtl" lang="ar" maxLength={80} {...bind('labelAr')} />
      <TextField
        label={t('phone')}
        hint={publicCode ? t('publicNumber') : t('phoneHint')}
        type="tel"
        dir="ltr"
        required
        readOnly={publicCode !== null}
        pattern={PHONE_INPUT_PATTERN}
        value={fields.phone}
        onChange={changePhone}
      />
      <TextField label={t('addressEn')} dir="ltr" maxLength={200} {...bind('addressEn')} />
      <TextField
        label={t('addressAr')}
        dir="rtl"
        lang="ar"
        maxLength={200}
        {...bind('addressAr')}
      />
      <Select
        label={t('verification')}
        options={EMERGENCY_VERIFICATIONS.map((value) => ({
          value,
          label: t(`verificationName.${value}`),
        }))}
        {...bind('verification')}
      />
      <TextField
        label={t('sourceUrl')}
        type="url"
        dir="ltr"
        maxLength={500}
        required={isVerified}
        {...bind('sourceUrl')}
      />
      <TextField
        label={t('sourceCheckedOn')}
        type="date"
        required={isVerified}
        {...bind('sourceCheckedOn')}
      />
    </DialogFrame>
  );
}
