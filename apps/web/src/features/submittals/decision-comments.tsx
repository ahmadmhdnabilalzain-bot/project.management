import type { SubmittalDetail } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Card, Heading } from '../../components/ui';

/**
 * The reasons written with the decisions, in the reviewers' own words. Outside the step list, which
 * a phone keeps closed: whoever gets a record back has to see why.
 */
export function DecisionComments({ steps }: { readonly steps: SubmittalDetail['reviewSteps'] }) {
  const { t } = useTranslation('document-control');
  const commented = steps.filter((step) => step.comment !== null);
  if (commented.length === 0) return null;
  return (
    <Card className="flex flex-col gap-3">
      <Heading level={2} className="text-lg">
        {t('submittals.comments')}
      </Heading>
      <ul className="flex flex-col gap-3">
        {commented.map((step) => (
          <li key={step.stepId} className="flex flex-col gap-1">
            <p className="text-sm font-medium">
              {[
                step.organisationName,
                // The consultant answers twice on a method statement; this says which is which.
                step.stepKey === 'hseReview' && t('submittals.review.hse'),
                step.outcome && t(`submittals.outcome.${step.outcome}`),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <p dir="auto" className="whitespace-pre-wrap break-words">
              {step.comment}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
