import { DEVICE_KINDS, type LocationChoice } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useEnrol } from './device-queries';

/**
 * Register one device. The id of the request is fixed while the dialog is open, so sending again
 * after a lost answer makes no second device.
 */
export function EnrolDialog({
  projectId,
  locations,
  locationName,
  isListCut,
  onClose,
}: {
  readonly projectId: string;
  readonly locations: readonly LocationChoice[];
  readonly locationName: (location: LocationChoice) => string;
  /** The project has more places than one page holds. */
  readonly isListCut: boolean;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('attendance');
  const user = useSignedInUser();
  const command = useEnrol(user, projectId);
  const form = useId();
  const [clientId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState('');
  const [kind, setKind] = useState('');
  const [locationId, setLocationId] = useState('');
  const [isTried, setTried] = useState(false);
  const chosenKind = DEVICE_KINDS.find((one) => one === kind);
  const answer = command.data;

  const send = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (name.trim() === '' || !chosenKind || locationId === '') return;
    command.mutate({
      clientId,
      name: name.trim(),
      kind: chosenKind,
      locationId,
      mode: 'unattended',
      credentialClass: 'vendor_hmac',
    });
  };

  if (answer) {
    return (
      <Dialog
        isOpen
        title={t('devices.registered')}
        description={answer.device.name}
        onClose={onClose}
        footer={<Button onClick={onClose}>{t('review.close')}</Button>}
      >
        {answer.credential ? (
          <div className="flex flex-col gap-3">
            <p role="alert" className="font-medium">
              {t('devices.secretOnce')}
            </p>
            <dl className="flex flex-col gap-2 text-sm">
              <dt className="text-text-muted">{t('devices.keyId')}</dt>
              <dd dir="ltr" className="font-mono break-all select-all">
                {answer.credential.keyId}
              </dd>
              <dt className="text-text-muted">{t('devices.secret')}</dt>
              <dd dir="ltr" className="font-mono break-all select-all">
                {answer.credential.secret}
              </dd>
            </dl>
            <p className="text-sm text-text-muted">{t('devices.thenApprove')}</p>
          </div>
        ) : (
          <p role="alert">{t('devices.secretGone')}</p>
        )}
      </Dialog>
    );
  }

  return (
    <Dialog
      isOpen
      title={t('devices.enrol')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('review.close')}
          </Button>
          <Button type="submit" form={form} isLoading={command.isPending}>
            {t('devices.register')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={send} className="flex flex-col gap-3">
        <TextField
          label={t('devices.name')}
          required
          maxLength={80}
          value={name}
          error={isTried && name.trim() === '' ? t('devices.nameNeeded') : undefined}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
        <Select
          label={t('devices.kind')}
          required
          placeholder={t('review.choose')}
          value={kind}
          error={isTried && kind === '' ? t('devices.kindNeeded') : undefined}
          onChange={(event) => {
            setKind(event.target.value);
          }}
          options={DEVICE_KINDS.map((one) => ({ value: one, label: t(`devices.kinds.${one}`) }))}
        />
        <Select
          label={t('devices.location')}
          required
          placeholder={t('review.choose')}
          value={locationId}
          error={isTried && locationId === '' ? t('devices.locationNeeded') : undefined}
          onChange={(event) => {
            setLocationId(event.target.value);
          }}
          options={locations.map((one) => ({ value: one.id, label: locationName(one) }))}
        />
        {isListCut && (
          <p className="text-sm text-text-muted">
            {t('devices.placesCut', { number: locations.length })}
          </p>
        )}
        {command.error && (
          <ErrorState title={t('devices.failed')} error={command.error} headingLevel={3} />
        )}
      </form>
    </Dialog>
  );
}
