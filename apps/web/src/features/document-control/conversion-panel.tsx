import { useTranslation } from 'react-i18next';
import { Button, ErrorState } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import type { Conversion } from './use-conversion';

const PROBLEMS = [
  'missing-reference',
  'missing-image',
  'missing-underlay',
  'replaced-font',
  'not-drawn',
  'proxy-object',
  'no-paper-size',
  'plot-style',
  'damaged-entity',
] as const;
const FAILURES = ['SOURCE_UNREADABLE', 'NOTHING_TO_DRAW', 'TOO_LARGE', 'TIME_LIMIT'] as const;

const oneOf = <T extends string>(known: readonly T[], value: string | null): T | undefined =>
  known.find((candidate) => candidate === value);

/**
 * Says that a PDF was made from a drawing file, what could not be drawn, and lets the company that
 * uploaded it confirm that it compared the two. Nothing is shared before that.
 */
export function ConversionPanel({
  conversion,
  confirm,
  onCheckAgain,
  unconfirmed,
}: {
  readonly conversion: Conversion;
  readonly confirm: {
    readonly mutate: (fileId: string) => void;
    readonly isPending: boolean;
    readonly error: Error | null;
  };
  /** What waits for the comparison, where it is not sharing a drawing. */
  readonly unconfirmed?: string;
  readonly onCheckAgain: () => void;
}) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const { fileId, status, confirmedAt, mayConfirm, problems, fitted } = conversion;
  return (
    <section
      aria-label={t('conversion.title')}
      className="flex flex-col items-start gap-2 rounded-card border border-info-line bg-info-tint p-4"
    >
      <h2 className="font-semibold">{t('conversion.title')}</h2>
      {status === 'preparing' && (
        <>
          <p>{t('conversion.preparing')}</p>
          <Button variant="secondary" size="sm" onClick={onCheckAgain}>
            {t('conversion.checkAgain')}
          </Button>
        </>
      )}
      {status === 'failed' && (
        <p>
          {t(`conversion.failed.${oneOf(FAILURES, conversion.failureCode) ?? 'OTHER'}`)}{' '}
          {t('conversion.uploadPdf')}
        </p>
      )}
      {status === 'ready' && (
        <>
          <p>
            {confirmedAt === null
              ? (unconfirmed ?? t('conversion.unconfirmed'))
              : t('conversion.confirmed', { date: format.date(new Date(confirmedAt)) })}
          </p>
          {fitted && <p>{t('conversion.fitted')}</p>}
          {problems.length > 0 && (
            <ul className="max-w-full list-disc ps-5 break-words">
              {problems.map((problem) => (
                <li key={`${problem.kind}:${problem.name}`}>
                  {t(`conversion.problem.${oneOf(PROBLEMS, problem.kind) ?? 'other'}`)}
                  {problem.name !== '' && (
                    <>
                      : <bdi dir="ltr">{problem.name}</bdi>
                    </>
                  )}
                  {problem.count > 1 && ` (${format.number(problem.count)})`}
                </li>
              ))}
            </ul>
          )}
          {mayConfirm && (
            <Button
              isLoading={confirm.isPending}
              onClick={() => {
                confirm.mutate(fileId);
              }}
            >
              {t('conversion.confirm')}
            </Button>
          )}
          {confirm.error && (
            <ErrorState title={t('conversion.confirmFailed')} error={confirm.error} />
          )}
        </>
      )}
    </section>
  );
}
