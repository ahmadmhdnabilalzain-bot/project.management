/** Beside the sheet: every stamp on the revision as a list, and where a new one starts. */
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, ErrorState, Heading } from '../../../components/ui';
import { useFormatters } from '../../../i18n/use-formatters';
import type { StampsView } from './use-stamps';

export function StampList({ stamps }: { readonly stamps: StampsView }) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  if (stamps.placed.length === 0) return <p className="text-text-muted">{t('stamps.empty')}</p>;
  return (
    <ul className="flex flex-col divide-y divide-divider">
      {stamps.placed.map((stamp) => (
        <li key={stamp.id} className="flex flex-col gap-1 py-2">
          <bdi className="font-medium break-words">{stamp.companyName}</bdi>
          <span className="text-sm text-text-muted">
            {t(`stamps.purpose.${stamp.purpose}`)} · {t('stamps.page', { page: stamp.page })} ·{' '}
            <bdi>{format.date(new Date(stamp.appliedAt))}</bdi>
          </span>
          {stamp.appliedBy && (
            <span className="text-sm text-text-muted">
              {t('stamps.by')} <bdi>{stamp.appliedBy}</bdi>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** `isBusy`: something else is being placed on the sheet. */
export function StampsCard({
  stamps,
  isBusy,
}: {
  readonly stamps: StampsView;
  readonly isBusy: boolean;
}) {
  const { t } = useTranslation('document-control');
  const headingId = useId();
  const { query, mine, placed } = stamps;
  // Nothing on the drawing and nothing to place: no card.
  if (!query.error && placed.length === 0 && mine.length === 0) return null;
  return (
    <section aria-labelledby={headingId}>
      <Heading level={2} id={headingId} className="mb-3 text-lg">
        {t('stamps.title')}
      </Heading>
      <Card>
        <div className="flex flex-col gap-3">
          {query.error ? (
            <ErrorState
              title={t('stamps.loadFailed')}
              error={query.error}
              onRetry={() => void query.refetch()}
              headingLevel={3}
            />
          ) : (
            <StampList stamps={stamps} />
          )}
          {/* Always there, so that what is put in it is announced. */}
          <p role="status" className="sr-only">
            {stamps.isSaved && t('stamps.saved')}
          </p>
          {!stamps.isPlacing &&
            !isBusy &&
            mine.map((stamp) => (
              <Button
                key={stamp.stampId}
                variant="secondary"
                onClick={() => {
                  stamps.start(stamp.stampId, stamp.name);
                }}
              >
                {t('stamps.place', { name: stamp.name })}
              </Button>
            ))}
        </div>
      </Card>
    </section>
  );
}
