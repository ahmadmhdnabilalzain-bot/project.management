import type { ProjectReferences } from '@pm/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState, Skeleton } from '../../components/ui';
import { useCompanyCan } from '../../shell/company-permissions';
import { useSignedInUser } from '../auth/session-context';
import { useProjectReferences } from './references-queries';
import { ReferencesDialog } from './references-dialog';
import { REFERENCE_FIELDS } from './reference-fields';

/** What an authority calls the project. Written once here, printed on frozen reports. */
export function ReferencesPanel({ projectId }: { readonly projectId: string }) {
  const { t } = useTranslation('setup');
  const heading = useId();
  const can = useCompanyCan();
  const references = useProjectReferences(useSignedInUser(), projectId);
  /** The record as the person opened it: its version is the one a save is made against. */
  const [editing, setEditing] = useState<ProjectReferences | null>(null);

  return (
    <section aria-labelledby={heading} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={heading} className="text-lg font-semibold">
          {t('references.title')}
        </h2>
        {can('project:edit') && references.data !== undefined && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setEditing(references.data ?? null);
            }}
          >
            {t('references.edit')}
          </Button>
        )}
      </div>
      {references.isPending && <Skeleton />}
      {references.error !== null && references.data === undefined && (
        <ErrorState
          title={t('references.errorTitle')}
          error={references.error}
          onRetry={() => void references.refetch()}
          headingLevel={3}
        />
      )}
      {references.data !== undefined && <Facts references={references.data} />}
      {editing !== null && (
        <ReferencesDialog
          projectId={projectId}
          references={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
    </section>
  );
}

function Facts({ references }: { readonly references: ProjectReferences }) {
  const { t } = useTranslation('setup');
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
      {REFERENCE_FIELDS.map((field) => (
        <div key={field} className="min-w-0 break-words">
          <dt className="text-xs text-text-muted">{t(`references.${field}`)}</dt>
          <dd>
            {references[field] === null ? (
              <span className="text-text-muted">{t('references.none')}</span>
            ) : (
              <bdi>{references[field]}</bdi>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
