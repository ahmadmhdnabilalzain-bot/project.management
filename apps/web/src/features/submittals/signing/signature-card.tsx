import type { SignatureVerdict, SubmittalDetail, SubmittalSignature } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Card, ErrorState, Heading, type BadgeTone } from '../../../components/ui';
import { useFormatters } from '../../../i18n/use-formatters';
import { useSignedInUser } from '../../auth/session-context';
import { useSubmittalSignatures } from '../submittal-queries';
import { signerRoleKey } from './signer-role';

const TONES: Record<SignatureVerdict, BadgeTone> = {
  valid: 'success',
  invalid: 'danger',
  indeterminate: 'warning',
  superseded: 'neutral',
  revoked: 'danger',
};

/** Whether there can be a signature to show: a signed step that is decided, or an earlier round. */
const mayHaveSignatures = (submittal: SubmittalDetail): boolean =>
  submittal.revisions.length > 1 ||
  submittal.reviewSteps.some((step) => step.signatureRequired && step.outcome !== null);

export function SignatureCard({
  projectId,
  submittal,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const heading = useId();
  const { data, error, refetch } = useSubmittalSignatures(
    user,
    projectId,
    submittal,
    mayHaveSignatures(submittal),
  );
  if (!data && error) {
    return (
      <ErrorState
        title={t('submittals.signatures.errorTitle')}
        error={error}
        onRetry={() => void refetch()}
      />
    );
  }
  if (!data || data.length === 0) return null;
  return (
    <Card>
      <section aria-labelledby={heading}>
        <Heading level={2} className="mb-1 text-lg" id={heading}>
          {t('submittals.signatures.title')}
        </Heading>
        <p className="mb-3 text-sm text-text-muted">{t('submittals.signatures.checkedAgainst')}</p>
        <ul className="flex flex-col divide-y divide-divider">
          {data.map((signature) => (
            <Signature key={signature.signatureId} signature={signature} />
          ))}
        </ul>
      </section>
    </Card>
  );
}

function Signature({ signature }: { readonly signature: SubmittalSignature }) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  return (
    <li className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <bdi className="font-medium">
          {signature.signerName ?? t('submittals.signatures.noName')}
        </bdi>
        <Badge tone={TONES[signature.verdict]}>
          {t(`submittals.signatures.verdict.${signature.verdict}`)}
        </Badge>
      </div>
      <p className="text-sm text-text-muted">
        {t(signerRoleKey(signature.roleKey))}
        <span aria-hidden="true"> · </span>
        <bdi>{signature.organisationName}</bdi>
      </p>
      <p className="text-sm">
        {t(`submittals.outcome.${signature.outcome}`)}
        <span aria-hidden="true"> · </span>
        {t('submittals.revisionNo', { number: signature.revisionNo })}
      </p>
      <p className="text-sm text-text-muted">
        <time dateTime={signature.signedAt}>{format.dateTime(new Date(signature.signedAt))}</time>
      </p>
    </li>
  );
}
