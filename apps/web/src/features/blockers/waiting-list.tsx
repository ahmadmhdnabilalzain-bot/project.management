import { useTranslation } from 'react-i18next';
import { Button, Card, EmptyState, Heading } from '../../components/ui';
import type { Draft } from './offline/outbox';
import { PHOTOS_CLOSED, type BlockerDraft } from './offline/session';

/** What this device still holds for the project: waiting for a signal, or refused. */
export function WaitingList({
  drafts,
  onEdit,
  onDelete,
}: {
  readonly drafts: readonly Draft<BlockerDraft>[];
  readonly onEdit: (draft: Draft<BlockerDraft>) => void;
  readonly onDelete: (draft: Draft<BlockerDraft>) => void;
}) {
  const { t } = useTranslation('blockers');
  const { t: errors } = useTranslation('errors');
  return (
    <section aria-label={t('offline.waiting.title')} className="flex flex-col gap-3">
      <Heading level={2}>{t('offline.waiting.title')}</Heading>
      {drafts.length === 0 && <EmptyState title={t('offline.waiting.none')} />}
      <ul className="flex flex-col gap-3">
        {drafts.map((draft) => (
          <li key={draft.clientId}>
            <Card>
              <p dir="auto" className="font-medium">
                {draft.content
                  ? draft.content.titleEn || draft.content.titleAr || t('offline.waiting.untitled')
                  : t('offline.waiting.unreadable')}
              </p>
              <p className="text-sm text-text-muted">
                {draft.state === 'refused'
                  ? t('offline.waiting.refused')
                  : t('offline.waiting.queued')}
              </p>
              {draft.problemCode && (
                <p className="text-sm text-critical">
                  {draft.problemCode === PHOTOS_CLOSED
                    ? t('offline.waiting.photosClosed')
                    : errors(`code.${draft.problemCode as 'NOT_FOUND'}`, {
                        defaultValue: draft.problemCode,
                      })}
                </p>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                {draft.state === 'refused' &&
                  draft.content &&
                  draft.problemCode !== PHOTOS_CLOSED && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        onEdit(draft);
                      }}
                    >
                      {t('offline.waiting.edit')}
                    </Button>
                  )}
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    if (window.confirm(t('offline.waiting.confirmDelete'))) onDelete(draft);
                  }}
                >
                  {t('offline.waiting.delete')}
                </Button>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}
