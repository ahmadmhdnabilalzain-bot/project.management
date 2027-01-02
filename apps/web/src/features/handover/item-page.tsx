import type { CloseoutItemDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Badge, Card, PageHeader } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { Decision } from './decision';
import { Facts } from './facts';
import { ItemActions } from './item-actions';
import { PageState } from './page-state';
import { inProject, ITEMS_PATH } from './paths';
import { useItem } from './queries';
import { ItemHistory } from './item-history';
import { ItemStatusBadge, useCompanyName, useDay, useLocalTitle } from './text';

export function ItemPage() {
  const { t } = useTranslation('handover');
  const projectId = useProjectId() ?? '';
  const { itemId = '' }: { itemId?: string } = useParams({ strict: false });
  const item = useItem(useSignedInUser(), projectId, itemId);
  const titleOf = useLocalTitle();
  const title = item.data ? (titleOf(item.data) ?? t('untitled')) : t('item');
  useDocumentTitle(title);
  return (
    <PageState title={t('item')} query={item}>
      {item.data && (
        <>
          <PageHeader
            title={title}
            breadcrumbs={[
              { label: t('packageTitle'), to: inProject(ITEMS_PATH, projectId) },
              { label: item.data.ref },
            ]}
            subtitle={<ItemStatusBadge status={item.data.status} />}
          />
          <div className="mb-5 flex flex-col gap-5">
            <ItemActions projectId={projectId} item={item.data} />
            {item.data.review && (
              <Decision
                projectId={projectId}
                title={t('yourStep.review')}
                step={item.data.review}
                outcomes={['approved', 'revise_and_resubmit']}
              />
            )}
            {item.data.waiverDecision && (
              <Decision
                projectId={projectId}
                title={t('yourStep.waiver')}
                step={item.data.waiverDecision}
                outcomes={['approved', 'rejected']}
              />
            )}
            {item.data.dueDateDecision && (
              <Decision
                projectId={projectId}
                title={t('yourStep.dueDate')}
                step={item.data.dueDateDecision}
                outcomes={['approved', 'rejected']}
              />
            )}
          </div>
          <Record item={item.data} />
        </>
      )}
    </PageState>
  );
}

function Record({ item }: { readonly item: CloseoutItemDetail }) {
  const { t } = useTranslation('handover');
  const companyName = useCompanyName();
  const format = useFormatters();
  const day = useDay();
  const named = (company: CloseoutItemDetail['reviewer']) =>
    company === null ? t('nobody') : companyName(company);
  return (
    <div className="flex flex-col gap-5">
      {item.overdue && <Badge tone="danger">{t('overdue')}</Badge>}
      <Facts
        rows={[
          [t('field.category'), t(`category.${item.category}`)],
          [t('field.provider'), companyName(item.provider)],
          [t('field.namedCompany'), named(item.namedCompany)],
          [
            t('field.reviewer'),
            item.reviewer === null ? t('noReviewer') : companyName(item.reviewer),
          ],
          [t('field.dueOn'), item.dueOn === null ? t('noDate') : day(item.dueOn)],
          [t('field.required'), t(item.required ? 'required' : 'optional')],
          [t('field.system'), item.systemLabel ?? t('nobody')],
          [t('field.rounds'), format.number(item.currentRoundNo)],
        ]}
      />
      {item.notApplicableReason !== null && (
        <Card title={t('notApplicableBecause')}>
          <p>
            <bdi>{item.notApplicableReason}</bdi>
          </p>
        </Card>
      )}
      <ItemHistory item={item} />
    </div>
  );
}
