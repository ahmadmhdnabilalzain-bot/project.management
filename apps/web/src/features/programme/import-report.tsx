/** What became of an import: counts, why it was refused, and what it could not keep. */
import type { ProgrammeImport } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { reasonKey, warningKey } from './report-reason';

export function ImportReport({ result }: { readonly result: ProgrammeImport }) {
  const { t } = useTranslation(['programme', 'errors']);
  const report = result.report;
  if (report === null) return null;
  const isApplied = result.status === 'applied';
  return (
    <div className="mt-3 rounded-card border border-divider p-3 text-sm" role="status">
      <p className="font-medium">
        {isApplied
          ? t('report.applied', { activities: report.activities, links: report.links })
          : t('report.invalid')}
      </p>
      {report.refusal !== null && <Reason refusal={report.refusal} />}
      {(report.faults.length > 0 || report.warnings.length > 0) && (
        <Lines report={report} isApplied={isApplied} />
      )}
    </div>
  );
}

/** An import can lose tens of thousands of things: drawn at once they would freeze the page. */
const WARNINGS_PER_STEP = 500;

/** Every fault and warning: nobody accepts a loss that was not shown to them. */
function Lines({
  report,
  isApplied,
}: {
  readonly report: NonNullable<ProgrammeImport['report']>;
  readonly isApplied: boolean;
}) {
  const { t } = useTranslation('programme');
  const [limit, setLimit] = useState(WARNINGS_PER_STEP);
  const shown = report.warnings.slice(0, limit);
  return (
    <>
      {report.warnings.length > 0 && (
        <p className="mt-2">{t('report.warnings', { count: report.warnings.length })}</p>
      )}
      <div
        role="region"
        aria-label={t('report.lines')}
        // The list scrolls, so the keyboard has to reach it.
        tabIndex={0}
        className="mt-1 max-h-64 overflow-y-auto rounded-control border border-divider p-2"
      >
        <ul className="list-disc ps-5">
          {report.faults.map((fault, index) => (
            <li key={`fault-${index}`}>
              <bdi dir="ltr">{`${fault.table} ${fault.ref} ${fault.field}`}</bdi>
            </li>
          ))}
          {shown.map((warning, index) => {
            const key = warningKey(warning.code, isApplied);
            return (
              <li key={index}>
                {key === undefined ? <bdi dir="ltr">{warning.code}</bdi> : t(key)}{' '}
                <bdi dir="ltr">{warning.ref}</bdi>
              </li>
            );
          })}
        </ul>
      </div>
      {shown.length < report.warnings.length && (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <p>{t('report.showing', { shown: shown.length, total: report.warnings.length })}</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setLimit(limit + WARNINGS_PER_STEP);
            }}
          >
            {t('report.showMore')}
          </Button>
        </div>
      )}
      {report.warningsLeftOut > 0 && (
        <p className="mt-2">{t('report.leftOut', { count: report.warningsLeftOut })}</p>
      )}
    </>
  );
}

function Reason({ refusal }: { readonly refusal: string }) {
  const { t } = useTranslation('programme');
  const key = reasonKey(refusal);
  return (
    <p>
      {t('report.refusal')} {key === undefined ? <bdi dir="ltr">{refusal}</bdi> : t(key)}
    </p>
  );
}
