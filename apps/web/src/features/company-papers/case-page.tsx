import type { ProCaseDetailResponse } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Badge, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { CaseActions } from './case-actions';
import { CasePapers } from './case-papers';
import { CaseTimeline } from './case-timeline';
import { companyNameOf, isOverdue, STATUS_TONE } from './case-words';
import { Stack, useFocusWhenOpenerGone } from './parts';
import { CASES_PATH } from './paths';
import { useCaseChanges, useProCase } from './pro-case-queries';
import { useCompany } from './queries';
import { useTypeWords } from './words';

export function CasePage() {
  const { may } = useCompany();
  const params: Readonly<Record<string, unknown>> = useParams({ strict: false });
  const caseId = String(params['caseId']);
  return may('pro_case:view') ? <Case key={caseId} caseId={caseId} /> : <NotFoundPage />;
}

function Case({ caseId }: { readonly caseId: string }) {
  const { t } = useTranslation('company-papers');
  const found = useProCase(caseId);
  useDocumentTitle(t('cases.title'));
  if (found.isPending) return <Skeleton />;
  if (found.data === undefined) {
    return (
      <ErrorState
        title={t('loadFailed')}
        error={found.error}
        onRetry={() => void found.refetch()}
      />
    );
  }
  return <Found found={found.data} />;
}

function Found({ found }: { readonly found: ProCaseDetailResponse }) {
  const { t } = useTranslation('company-papers');
  const words = useTypeWords();
  const changes = useCaseChanges(found);
  const { move } = changes;
  // A move can take its own button off the page.
  const region = useFocusWhenOpenerGone(move.isPending, move.submittedAt);
  const company = companyNameOf(found, words.isArabic);
  const title = found.personName ?? company;
  const facts = [
    {
      name: t('paper.state'),
      value: <Badge tone={STATUS_TONE[found.status]}>{t(`cases.status.${found.status}`)}</Badge>,
    },
    {
      name: t('cases.target'),
      value: (
        <span className="flex flex-wrap items-center gap-2">
          {words.day(found.targetDate)}
          {isOverdue(found) && <Badge tone="danger">{t('cases.overdue')}</Badge>}
        </span>
      ),
    },
    { name: t('cases.pro'), value: <bdi>{found.assignedProName ?? t('cases.nobody')}</bdi> },
    { name: t('cases.opened'), value: words.day(found.createdAt) },
  ];
  return (
    <Stack>
      <PageHeader
        title={title}
        breadcrumbs={[{ label: t('cases.back'), to: CASES_PATH }, { label: title }]}
        description={[t(`cases.actions.${found.requestedAction}`), found.personName && company]
          .filter(Boolean)
          .join(' · ')}
      />
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {facts.map((fact) => (
          <div key={fact.name}>
            <dt className="text-xs text-text-muted">{fact.name}</dt>
            <dd>{fact.value}</dd>
          </div>
        ))}
      </dl>
      <div ref={region} tabIndex={-1} className="flex flex-col gap-4">
        <CaseActions found={found} changes={changes} />
        <CasePapers found={found} changes={changes} />
        <CaseTimeline found={found} />
      </div>
    </Stack>
  );
}
