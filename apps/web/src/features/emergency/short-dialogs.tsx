import type { EmergencyPlanView } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextField } from '../../components/ui';
import { DialogFrame, type SavingProps } from './dialog-frame';
import { orNull } from './form-values';
import type { TreeChange } from './queries';

type Plan = NonNullable<EmergencyPlanView['plan']>;

/** Where the site is, for the person on the phone to the ambulance. */
export function SiteDialog({
  plan,
  onSave,
  ...saving
}: SavingProps & { readonly plan: Plan; readonly onSave: (change: TreeChange) => void }) {
  const { t } = useTranslation('emergency');
  const [en, setEn] = useState(plan.siteAddressEn ?? '');
  const [ar, setAr] = useState(plan.siteAddressAr ?? '');
  const [gate, setGate] = useState(plan.siteGateNote ?? '');
  return (
    <DialogFrame
      title={t('editSite')}
      onSubmit={() => {
        onSave({
          kind: 'site',
          rowVersion: plan.rowVersion,
          body: {
            siteAddressEn: orNull(en),
            siteAddressAr: orNull(ar),
            siteGateNote: orNull(gate),
          },
        });
      }}
      {...saving}
    >
      <TextField
        label={t('addressEn')}
        dir="ltr"
        maxLength={200}
        value={en}
        onChange={(event) => {
          setEn(event.target.value);
        }}
      />
      <TextField
        label={t('addressAr')}
        dir="rtl"
        lang="ar"
        maxLength={200}
        value={ar}
        onChange={(event) => {
          setAr(event.target.value);
        }}
      />
      <TextField
        label={t('gateNote')}
        maxLength={200}
        value={gate}
        onChange={(event) => {
          setGate(event.target.value);
        }}
      />
    </DialogFrame>
  );
}

/** Takes a line or a service off, with the reason the log keeps. */
export function RetireDialog({
  onRetire,
  ...saving
}: SavingProps & { readonly onRetire: (reason: string) => void }) {
  const { t } = useTranslation('emergency');
  const [reason, setReason] = useState('');
  return (
    <DialogFrame
      title={t('removeTitle')}
      saveLabel={t('remove')}
      onSubmit={() => {
        onRetire(reason.trim());
      }}
      {...saving}
    >
      <TextField
        label={t('reason')}
        required
        maxLength={160}
        value={reason}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </DialogFrame>
  );
}
