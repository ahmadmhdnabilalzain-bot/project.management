import type { PlantAssetDetail, PlantCertificate, PlantCertificateState } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, TextArea, type BadgeTone } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { CertificateDialog } from './certificate-dialog';
import { CertificateFiles, useCertificateFiles } from './certificate-files';
import { CommandError } from './command-error';
import { FormDialog } from './form-dialog';
import { useCertificateDecision } from './queries';

const TONES: Record<PlantCertificateState, BadgeTone> = {
  pending_verification: 'info',
  verified: 'success',
  expiring: 'warning',
  expired: 'danger',
  rejected: 'danger',
  superseded: 'neutral',
};

export function CertificatesCard({
  projectId,
  asset,
}: {
  readonly projectId: string;
  readonly asset: PlantAssetDetail;
}) {
  const { t } = useTranslation('plant');
  const [isAdding, setAdding] = useState(false);
  return (
    <Card
      title={t('certificate.title')}
      actions={
        asset.actions.includes('add_certificate') && (
          <Button
            variant="secondary"
            onClick={() => {
              setAdding(true);
            }}
          >
            {t('certificate.add')}
          </Button>
        )
      }
    >
      {asset.certificates.length === 0 ? (
        <p className="text-text-muted">{t('certificate.none')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider">
          {asset.certificates.map((certificate) => (
            <li key={certificate.id} className="py-3">
              <Certificate projectId={projectId} certificate={certificate} />
            </li>
          ))}
        </ul>
      )}
      {isAdding && (
        <CertificateDialog
          projectId={projectId}
          asset={asset}
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
    </Card>
  );
}

function Certificate({
  projectId,
  certificate,
}: {
  readonly projectId: string;
  readonly certificate: PlantCertificate;
}) {
  const { t } = useTranslation('plant');
  const format = useFormatters();
  const files = useCertificateFiles(projectId, certificate.id);
  const { verify } = useCertificateDecision(useSignedInUser(), projectId);
  const [isRefusing, setRefusing] = useState(false);
  const number = certificate.certificateNo;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          {t(`certificateType.${certificate.certificateType}`)} · <bdi>{number}</bdi>
        </p>
        <Badge tone={TONES[certificate.state]}>{t(`certificateState.${certificate.state}`)}</Badge>
      </div>
      <p className="text-sm text-text-muted">
        <bdi>{certificate.issuingBody}</bdi>
        {' · '}
        {t('certificate.validity', {
          from: format.date(new Date(certificate.validFrom)),
          to: format.date(new Date(certificate.validTo)),
        })}
      </p>
      {certificate.rejectionReason !== null && (
        <p className="text-sm">
          {t('certificate.refusedBecause')} <bdi>{certificate.rejectionReason}</bdi>
        </p>
      )}
      <CertificateFiles
        projectId={projectId}
        certificateId={certificate.id}
        canAdd={certificate.mayAttach}
      />
      {certificate.mayDecide && (
        <div className="flex flex-wrap gap-2">
          <Button
            isLoading={verify.isPending}
            aria-label={t('certificate.confirmNamed', { number })}
            onClick={() => {
              // What is confirmed is what is on the screen now.
              verify.mutate({
                certificateId: certificate.id,
                attachmentIds: (files.data ?? [])
                  .filter((file) => file.status === 'clean')
                  .map((file) => file.id),
                ifMatch: certificate.rowVersion,
              });
            }}
          >
            {t('certificate.confirm')}
          </Button>
          <Button
            variant="secondary"
            aria-label={t('certificate.refuseNamed', { number })}
            onClick={() => {
              setRefusing(true);
            }}
          >
            {t('certificate.refuse')}
          </Button>
        </div>
      )}
      {verify.error && <CommandError error={verify.error} />}
      {isRefusing && (
        <RefuseDialog
          projectId={projectId}
          certificate={certificate}
          onClose={() => {
            setRefusing(false);
          }}
        />
      )}
    </div>
  );
}

function RefuseDialog({
  projectId,
  certificate,
  onClose,
}: {
  readonly projectId: string;
  readonly certificate: PlantCertificate;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('plant');
  const { reject } = useCertificateDecision(useSignedInUser(), projectId);
  const [seen] = useState(certificate.rowVersion);
  const [reason, setReason] = useState('');
  const [isChecked, setChecked] = useState(false);
  return (
    <FormDialog
      title={t('certificate.refuseTitle')}
      submitLabel={t('certificate.refuse')}
      onClose={onClose}
      isSaving={reject.isPending}
      error={reject.error}
      onSubmit={() => {
        setChecked(true);
        if (reason.trim() !== '') {
          reject.mutate(
            { certificateId: certificate.id, reason: reason.trim(), ifMatch: seen },
            { onSuccess: onClose },
          );
        }
      }}
    >
      <TextArea
        label={t('certificate.reason')}
        required
        value={reason}
        error={isChecked && reason.trim() === '' ? t('form.check') : undefined}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </FormDialog>
  );
}
