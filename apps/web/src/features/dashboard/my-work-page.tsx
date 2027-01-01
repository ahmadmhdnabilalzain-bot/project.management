import { useTranslation } from 'react-i18next';
import { ShowcaseMyTasks } from 'virtual:showcase';
import { PageHeader } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { UpdatesPanel } from '../notifications/updates-panel';
import { useSession } from '../auth/use-session';
import { WorkPanel } from './work-panel';

/** Home: "My work" (spec 01, U-04): what waits for the person, and what happened. */
export function MyWorkPage() {
  const { t } = useTranslation('dashboard');
  const { displayName } = useSession();
  useDocumentTitle(t('myWork.title'));

  return (
    <>
      <PageHeader title={t('myWork.title')} description={t('welcome', { name: displayName })} />
      {/* The work first, also on a phone and for a screen reader; the updates beside it when there is room. */}
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <ShowcaseMyTasks />
          <WorkPanel />
        </div>
        <UpdatesPanel />
      </div>
    </>
  );
}
