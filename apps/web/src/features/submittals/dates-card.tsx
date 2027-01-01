import type { SubmittalDetail } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, Heading } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { daysBetweenInUae, isInOwnCheck } from './timing';

/** The dates of the revision shown, in one place, with how long the review took. */
export function DatesCard({ submittal }: { readonly submittal: SubmittalDetail }) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const heading = useId();
  const revision = submittal.revisions.find((entry) => entry.id === submittal.revisionId);
  const sent = revision?.submittedAt ?? null;
  if (!revision || sent === null) return null;
  const answered = revision.outcome === null ? null : lastDecision(submittal);
  const date = (value: string) => format.date(new Date(value));
  const after = (value: string) =>
    t('submittals.dates.after', { count: daysBetweenInUae(sent, value) });
  const rows: readonly (readonly [string, string, string?])[] = [
    [t('submittals.dates.sent'), date(sent)],
    ...(revision.reviewDueOn !== null
      ? [[t('submittals.dates.reviewDue'), date(revision.reviewDueOn)] as const]
      : isInOwnCheck(submittal)
        ? [[t('submittals.dates.reviewDue'), t('submittals.review.ownCheck')] as const]
        : []),
    ...(answered === null
      ? []
      : [[t('submittals.dates.answered'), date(answered), after(answered)] as const]),
    ...(revision.resubmissionDueOn === null
      ? []
      : [[t('submittals.dates.sendAgain'), date(revision.resubmissionDueOn)] as const]),
  ];

  return (
    <Card>
      <section aria-labelledby={heading}>
        <Heading level={2} className="mb-3 text-lg" id={heading}>
          {t('submittals.dates.title')}
        </Heading>
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
          {rows.map(([term, value, note]) => (
            <div key={term} className="contents">
              <dt className="text-sm text-text-muted">{term}</dt>
              <dd>
                {value}
                {note && <span className="ms-2 text-sm text-text-muted">{note}</span>}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </Card>
  );
}

/** When the last step the reader is told about was decided. */
function lastDecision(submittal: SubmittalDetail): string | null {
  const times = submittal.reviewSteps.flatMap((step) => step.decidedAt ?? []).sort();
  return times.at(-1) ?? null;
}
