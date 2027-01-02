import './locale-types';
import { RESPONSIBILITY_KINDS, type ResponsibilityRowResponse } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState, PageHeader, Select, Skeleton } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import type { Change } from './changes';
import { AddDialog, ChangeDialog, RetireDialog } from './dialogs';
import { namesFrom } from './names';
import {
  type ListView,
  useResponsibilityChange,
  useResponsibilityDirectory,
  useResponsibilityList,
} from './queries';
import { ResponsibilityTable } from './table';

/** What the open dialog is for. */
type Asked =
  | { readonly type: 'add' }
  | { readonly type: 'edit' | 'retire'; readonly row: ResponsibilityRowResponse };

/** Who answers for each trade and work package of the project, and where. */
export function ResponsibilityPage() {
  const { t, i18n } = useTranslation('responsibility');
  const user = useSignedInUser();
  const projectId = useProjectId() ?? '';
  const [view, setView] = useState<ListView>({ status: 'active', kind: '' });
  const [asked, setAsked] = useState<Asked>();
  const directory = useResponsibilityDirectory(user, projectId);
  const list = useResponsibilityList(user, projectId, view);
  const change = useResponsibilityChange(user, projectId);
  const isArabic = i18n.resolvedLanguage === 'ar';
  useDocumentTitle(t('title'));

  const mayEdit = directory.data?.me.mayEdit === true;
  const open = (next: Asked | undefined) => {
    change.reset();
    setAsked(next);
  };
  const header = (
    <PageHeader
      title={t('title')}
      description={t('description')}
      actions={
        mayEdit ? (
          <Button
            onClick={() => {
              open({ type: 'add' });
            }}
          >
            {t('add.action')}
          </Button>
        ) : undefined
      }
    />
  );

  const failure = (error: unknown) => (
    <ErrorState
      title={t('failed')}
      error={error}
      onRetry={() => {
        void directory.refetch();
        void list.refetch();
      }}
    />
  );

  if (!directory.data) {
    return (
      <>
        {header}
        {directory.error ? failure(directory.error) : <Skeleton />}
      </>
    );
  }

  const names = namesFrom(directory.data, isArabic);
  const dialog = {
    directory: directory.data,
    isArabic,
    isSaving: change.isPending,
    error: change.error,
    onClose: () => {
      open(undefined);
    },
    onSave: (wanted: Change) => {
      change.mutate(wanted, {
        onSuccess: () => {
          setAsked(undefined);
        },
      });
    },
  };

  return (
    <>
      {header}
      {!directory.data.me.oversees && <p className="mb-4 text-text-muted">{t('ownOnly')}</p>}
      {directory.data.truncated && <p className="mb-4 text-text-muted">{t('truncated')}</p>}
      <div className="mb-4 flex flex-wrap gap-3">
        <Select
          label={t('filter.kind')}
          value={view.kind}
          placeholder={t('filter.every')}
          options={RESPONSIBILITY_KINDS.map((value) => ({ value, label: t(`kind.${value}`) }))}
          onChange={(event) => {
            const kind = RESPONSIBILITY_KINDS.find((one) => one === event.target.value) ?? '';
            setView((current) => ({ ...current, kind }));
          }}
        />
        <Select
          label={t('filter.status')}
          value={view.status}
          options={[
            { value: 'active', label: t('filter.active') },
            { value: 'retired', label: t('retired') },
          ]}
          onChange={(event) => {
            const status = event.target.value === 'retired' ? 'retired' : 'active';
            setView((current) => ({ ...current, status }));
          }}
        />
      </div>
      {list.data ? (
        <ResponsibilityTable
          rows={list.data.pages.flatMap((page) => page.data)}
          names={names}
          showsReasons={view.status === 'retired'}
          isNarrowed={view.status === 'retired' || view.kind !== ''}
          actions={
            mayEdit
              ? {
                  onChange: (row) => {
                    open({ type: 'edit', row });
                  },
                  onRetire: (row) => {
                    open({ type: 'retire', row });
                  },
                }
              : undefined
          }
          footer={
            list.hasNextPage ? (
              <div className="flex flex-wrap items-center gap-3">
                {list.isFetchNextPageError && (
                  <p role="alert" className="text-critical">
                    {t('moreFailed')}
                  </p>
                )}
                <Button
                  variant="secondary"
                  isLoading={list.isFetchingNextPage}
                  onClick={() => void list.fetchNextPage()}
                >
                  {t('more')}
                </Button>
              </div>
            ) : undefined
          }
        />
      ) : list.error ? (
        failure(list.error)
      ) : (
        <Skeleton />
      )}
      {asked?.type === 'add' && <AddDialog {...dialog} />}
      {asked?.type === 'edit' && <ChangeDialog {...dialog} row={asked.row} names={names} />}
      {asked?.type === 'retire' && (
        <RetireDialog
          row={asked.row}
          names={names}
          isSaving={dialog.isSaving}
          error={dialog.error}
          onClose={dialog.onClose}
          onSave={dialog.onSave}
        />
      )}
    </>
  );
}
