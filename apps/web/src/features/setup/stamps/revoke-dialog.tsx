import { STAMP_REVOKE_REASONS, type RevokeStamp, type Stamp } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select } from '../../../components/ui';
import { useSignedInUser } from '../../auth/session-context';
import { useStampChange } from './queries';

/** Revoking the whole stamp, or only the version `versionNo`. */
export function RevokeDialog({
  stamp,
  versionNo,
  onClose,
}: {
  readonly stamp: Stamp;
  readonly versionNo?: number;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation(['stamps', 'setup']);
  const form = useId();
  const change = useStampChange(useSignedInUser(), stamp);
  // A second administrator confirms what was asked and does not choose again.
  const asked = versionNo === undefined ? stamp.revocationRequested : null;
  const [reason, setReason] = useState<RevokeStamp['reason']>(asked?.reason ?? 'retired');
  const isVersion = versionNo !== undefined;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (change.isPending) return;
    change.mutate(
      isVersion
        ? { kind: 'revokeVersion', versionNo, body: { reason } }
        : { kind: 'revoke', body: { reason } },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t(isVersion ? 'revoke.versionTitle' : 'revoke.title')}
      description={t(
        isVersion ? 'revoke.versionBody' : asked ? 'revoke.confirmBody' : 'revoke.body',
        asked ? { name: asked.byName } : {},
      )}
      onClose={onClose}
      isDismissible={!change.isPending}
      footer={
        <>
          <Button variant="secondary" data-autofocus onClick={onClose} disabled={change.isPending}>
            {t('setup:actions.cancel')}
          </Button>
          <Button type="submit" form={form} variant="danger" isLoading={change.isPending}>
            {t(isVersion || asked ? 'revoke.verb' : 'revoke.ask')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={submit} className="flex flex-col gap-4">
        {change.error !== null && (
          <ErrorState title={t('setup:failed')} error={change.error} headingLevel={3} />
        )}
        <Select
          label={t('revoke.reason')}
          value={reason}
          disabled={asked !== null}
          options={STAMP_REVOKE_REASONS.map((value) => ({ value, label: t(`reason.${value}`) }))}
          onChange={(event) => {
            setReason(event.target.value as RevokeStamp['reason']);
          }}
        />
      </form>
    </Dialog>
  );
}
