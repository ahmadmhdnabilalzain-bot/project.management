import type { PrecheckFinding, SubmittalDetail } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, Heading } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { usePrecheck } from './precheck-queries';

/**
 * What the checks of the project say of the files: on a draft with the way to run them, on a sent
 * revision what they said when it was sent.
 */
export function PrecheckCard({
  projectId,
  submittal,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const heading = useId();
  const { stored, run } = usePrecheck(user, projectId, submittal.id, submittal.revisionNo);
  const mayRun = submittal.state === 'draft' && submittal.actions.includes('edit');
  const report = stored.data;
  if (!mayRun && (report?.data.length ?? 0) === 0) return null;
  const notPassed = report?.data.filter((finding) => finding.result !== 'pass') ?? [];

  return (
    <Card>
      <section aria-labelledby={heading} className="flex flex-col gap-3">
        <Heading level={2} className="text-lg" id={heading}>
          {t('submittals.precheck.title')}
        </Heading>
        {(run.error ?? stored.error) && <CommandError error={run.error ?? stored.error} />}
        {report && report.ranAt !== null && notPassed.length === 0 && (
          <p role="status">
            {t(
              report.data.length === 0 ? 'submittals.precheck.none' : 'submittals.precheck.passed',
            )}
          </p>
        )}
        {notPassed.length > 0 && (
          <ul className="flex flex-col gap-3">
            {notPassed.map((finding) => (
              <Finding key={`${finding.attachmentId}-${finding.checkKey}`} finding={finding} />
            ))}
          </ul>
        )}
        {mayRun && (
          <Button
            variant="secondary"
            isLoading={run.isPending}
            onClick={() => {
              run.mutate();
            }}
          >
            {t('submittals.precheck.run')}
          </Button>
        )}
      </section>
    </Card>
  );
}

function Finding({ finding }: { readonly finding: PrecheckFinding }) {
  const { t } = useTranslation('document-control');
  const level =
    finding.result === 'not_checkable'
      ? 'unread'
      : finding.severity === 'block'
        ? 'stops'
        : 'warns';
  return (
    <li>
      <p className={level === 'stops' ? 'text-critical' : undefined}>
        {t(`submittals.precheck.level.${level}`)}
        {' · '}
        {finding.detailCode
          ? t(`submittals.precheck.code.${finding.detailCode}`)
          : t(`submittals.precheck.check.${finding.checkKey}`)}
      </p>
      <p className="text-sm break-words text-text-muted">
        <bdi>{finding.filename}</bdi>
        {finding.sheetRef && ` · ${t('submittals.precheck.sheet', { sheet: finding.sheetRef })}`}
        {finding.found && (
          <>
            {` · ${t('submittals.precheck.found')} `}
            <bdi>{finding.found}</bdi>
          </>
        )}
        {finding.expected && (
          <>
            {` · ${t('submittals.precheck.expected')} `}
            <bdi dir="ltr">{finding.expected}</bdi>
          </>
        )}
      </p>
    </li>
  );
}
