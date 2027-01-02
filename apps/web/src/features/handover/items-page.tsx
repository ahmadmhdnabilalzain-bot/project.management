import { CLOSEOUT_CATEGORIES, generateCloseoutItemsRoute, type CloseoutItem } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, EmptyState, PageHeader } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, useCommand } from './commands';
import { PageState } from './page-state';
import { ITEM_PATH } from './paths';
import { useItemList } from './queries';
import { HandoverTabs } from './tabs';
import { ItemStatusBadge, useCompanyName, useDay, useLocalTitle } from './text';

/** The close-out package, by category. */
export function ItemsPage() {
  const { t } = useTranslation('handover');
  useDocumentTitle(t('packageTitle'));
  const projectId = useProjectId() ?? '';
  const list = useItemList(useSignedInUser(), projectId);
  const items = list.data?.pages.flatMap((page) => page.data) ?? [];
  const command = useCommand(projectId);
  const generate = () => {
    command.mutate(async (client, key) =>
      client.call(generateCloseoutItemsRoute, {
        params: { projectId },
        idempotencyKey: key(['generate', items.length]),
      }),
    );
  };
  return (
    <>
      <PageHeader
        title={t('packageTitle')}
        {...(list.data?.pages[0]?.mayGenerate === true
          ? {
              actions: (
                <Button variant="secondary" isLoading={command.isPending} onClick={generate}>
                  {t('generate')}
                </Button>
              ),
            }
          : {})}
      />
      <HandoverTabs projectId={projectId} current="package" />
      <CommandError error={command.error} />
      <PageState title={t('packageTitle')} query={list}>
        {list.data && items.length === 0 && (
          <EmptyState headingLevel={2} title={t('noItemsTitle')} description={t('noItemsBody')} />
        )}
        <div className="flex flex-col gap-5">
          {CLOSEOUT_CATEGORIES.map((category) => {
            const own = items.filter((item) => item.category === category);
            if (own.length === 0) return null;
            return (
              <Card key={category} title={t(`category.${category}`)}>
                <ul className="divide-y divide-divider">
                  {own.map((item) => (
                    <Row key={item.id} projectId={projectId} item={item} />
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
        {list.hasNextPage && (
          <Button
            variant="secondary"
            className="mt-4"
            isLoading={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            {t('loadMore')}
          </Button>
        )}
      </PageState>
    </>
  );
}

function Row({ projectId, item }: { readonly projectId: string; readonly item: CloseoutItem }) {
  const { t } = useTranslation('handover');
  const titleOf = useLocalTitle();
  const companyName = useCompanyName();
  const day = useDay();
  return (
    <li className="flex flex-col gap-1 py-3">
      <span className="flex flex-wrap items-center justify-between gap-2">
        <Link to={ITEM_PATH} params={{ projectId, itemId: item.id }} className="underline">
          <bdi className="font-medium">{titleOf(item) ?? t('untitled')}</bdi>
        </Link>
        <ItemStatusBadge status={item.status} />
      </span>
      <span className="flex flex-wrap gap-x-3 text-sm text-text-muted">
        <bdi dir="ltr">{item.ref}</bdi>
        <bdi>{companyName(item.provider)}</bdi>
        {item.dueOn !== null && <span>{t('due', { day: day(item.dueOn) })}</span>}
        {item.overdue && <Badge tone="danger">{t('overdue')}</Badge>}
        {!item.required && <span>{t('optional')}</span>}
      </span>
    </li>
  );
}
