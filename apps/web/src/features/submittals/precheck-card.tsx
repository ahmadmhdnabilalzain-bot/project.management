import { TITLE_BLOCK_FIELDS, type PrecheckFinding, type SubmittalDetail } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, ErrorState, Heading } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { usePrecheck } from './precheck-queries';

const LEVELS = ['stops', 'warns', 'unread'] as const;

/** A check that could not run never stops a submit, whatever its severity. */
function levelOf({ result, severity }: PrecheckFinding): (typeof LEVELS)[number] {
  if (result === 'not_checkable') return 'unread';
  return severity === 'block' ? 'stops' : 'warns';
}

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
  if (!mayRun && !stored.error && (report?.data.length ?? 0) === 0) return null;
  // What stops sending is listed first.
  const notPassed = (report?.data.filter((finding) => finding.result !== 'pass') ?? []).toSorted(
    (a, b) => LEVELS.indexOf(levelOf(a)) - LEVELS.indexOf(levelOf(b)),
  );

  return (
    <Card>
      <section aria-labelledby={heading} className="flex flex-col gap-3">
        <Heading level={2} className="text-lg" id={heading}>
          {t('submittals.precheck.title')}
        </Heading>
        {run.error && <CommandError error={run.error} />}
        {stored.error && (
          <ErrorState
            error={stored.error}
            headingLevel={3}
            onRetry={() => {
              void stored.refetch();
            }}
          />
        )}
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
  const level = levelOf(finding);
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
            <Expected finding={finding} />
          </>
        )}
      </p>
    </li>
  );
}

/** The missing fields of a title block are keys, named here; a pattern or a marking is shown as is. */
function Expected({ finding }: { readonly finding: PrecheckFinding }) {
  const { t, i18n } = useTranslation('document-control');
  const expected = finding.expected ?? '';
  if (finding.checkKey !== 'title_block_present') return <bdi dir="ltr">{expected}</bdi>;
  const names = TITLE_BLOCK_FIELDS.filter((field) => expected.split(', ').includes(field)).map(
    (field) => t(`submittals.precheck.field.${field}`),
  );
  return <bdi>{new Intl.ListFormat(i18n.language, { type: 'unit' }).format(names)}</bdi>;
}
