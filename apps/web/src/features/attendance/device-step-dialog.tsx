import { DEVICE_REASONS, PROBLEM_CODES, type AttendanceDeviceResponse } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Dialog, ErrorState, Select } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useDeviceStep, type DeviceStep } from './device-queries';

const REFUSALS: Readonly<Record<string, 'samePerson' | 'changed'>> = {
  [PROBLEM_CODES.segregationOfDuties]: 'samePerson',
  [PROBLEM_CODES.staleVersion]: 'changed',
};

/** One step on one device, sent against the version the person was looking at. */
export function DeviceStepDialog({
  projectId,
  device,
  step,
  onClose,
}: {
  readonly projectId: string;
  readonly device: AttendanceDeviceResponse;
  readonly step: DeviceStep;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('attendance');
  const user = useSignedInUser();
  const command = useDeviceStep(user, projectId);
  const form = useId();
  const [reason, setReason] = useState('');
  const [isTried, setTried] = useState(false);
  const needsReason = step === 'suspend' || step === 'revoke';
  const refusal = command.error instanceof ApiError ? REFUSALS[command.error.code] : undefined;

  const send = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    const chosen = DEVICE_REASONS.find((one) => one === reason);
    if (needsReason && !chosen) return;
    command.mutate(
      { step, device, ...(needsReason && chosen ? { body: { reason: chosen } } : {}) },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t(`devices.step.${step}.title`)}
      description={device.name}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('review.close')}
          </Button>
          <Button
            type="submit"
            form={form}
            isLoading={command.isPending}
            disabled={refusal !== undefined}
          >
            {t(`devices.step.${step}.send`)}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={send} className="flex flex-col gap-3">
        <p className="text-sm text-text-muted">{t(`devices.step.${step}.explain`)}</p>
        {needsReason && (
          <Select
            label={t('devices.reason')}
            required
            placeholder={t('review.choose')}
            value={reason}
            error={isTried && reason === '' ? t('review.reasonNeeded') : undefined}
            onChange={(event) => {
              setReason(event.target.value);
            }}
            options={DEVICE_REASONS.map((one) => ({
              value: one,
              label: t(`devices.reasons.${one}`),
            }))}
          />
        )}
        {refusal && (
          <p role="alert" className="text-sm text-critical">
            {t(`devices.${refusal}`)}
          </p>
        )}
        {command.error && !refusal && (
          <ErrorState title={t('devices.failed')} error={command.error} headingLevel={3} />
        )}
      </form>
    </Dialog>
  );
}
