import type { Send, SubmittalDetail } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Card, ErrorState, Heading, type BadgeTone } from '../../../components/ui';
import { useFormatters } from '../../../i18n/use-formatters';
import { useCan } from '../../../shell/permissions';
import { useSignedInUser } from '../../auth/session-context';
import { SUBMITTAL_PERMISSIONS } from '../permissions';
import { useSends } from './send-queries';

const TONES: Record<Send['state'], BadgeTone> = {
  waiting: 'info',
  sent: 'success',
  failed: 'danger',
  suppressed: 'warning',
  unknown: 'warning',
};

/** What the company sent of this record. Only its own people are shown it. */
export function SentCard({
  projectId,
  submittal,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
}) {
  const user = useSignedInUser();
  const can = useCan();
  const isOwn = submittal.ownerOrganisationId === user.organisationId;
  if (!isOwn || !can(SUBMITTAL_PERMISSIONS.send)) return null;
  return <Sends projectId={projectId} submittalId={submittal.id} />;
}

function Sends({
  projectId,
  submittalId,
}: {
  readonly projectId: string;
  readonly submittalId: string;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const labelId = useId();
  const sends = useSends(user, projectId, submittalId);
  // Nothing to say until something was sent.
  if (!sends.error && !sends.data?.length) return null;
  return (
    <Card>
      <section aria-labelledby={labelId}>
        <Heading level={2} id={labelId} className="mb-3 text-lg">
          {t('submittals.send.sentTitle')}
        </Heading>
        {sends.error ? (
          <ErrorState
            title={t('submittals.send.sentFailed')}
            error={sends.error}
            onRetry={() => void sends.refetch()}
            headingLevel={3}
          />
        ) : (
          <ul className="flex flex-col divide-y divide-divider">
            {sends.data?.map((send) => (
              <Entry key={send.id} send={send} />
            ))}
          </ul>
        )}
      </section>
    </Card>
  );
}

function Entry({ send }: { readonly send: Send }) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  return (
    <li className="flex flex-col items-start gap-1 py-3 first:pt-0 last:pb-0">
      <Badge tone={TONES[send.state]}>{t(`submittals.send.state.${send.state}`)}</Badge>
      {send.failureCode && (
        <p className="text-sm">{t(`submittals.send.failure.${send.failureCode}`)}</p>
      )}
      <p className="text-sm">
        <bdi className="font-medium">{send.contactName ?? t('submittals.send.formerContact')}</bdi>
        {' · '}
        <bdi>{send.subcontractorName}</bdi>
      </p>
      <p className="text-sm text-text-muted">
        <bdi>{send.sentByName}</bdi> · {format.date(new Date(send.createdAt))} ·{' '}
        {t('submittals.revisionNo', { number: send.revisionNo })}
      </p>
      <ul className="text-sm text-text-muted">
        {send.files.map((file) => (
          <li key={file.attachmentId}>
            <bdi className="break-all">{file.filename}</bdi>
          </li>
        ))}
      </ul>
      {send.note && (
        <p dir="auto" className="text-sm break-words whitespace-pre-wrap">
          {send.note}
        </p>
      )}
    </li>
  );
}
