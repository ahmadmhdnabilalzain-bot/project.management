/** Beside the sheet: every pin of the revision as a list, and where a new one starts. */
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState, Heading, Select, Skeleton } from '../../../components/ui';
import { useSignedInUser } from '../../auth/session-context';
import { BlockerSearch } from './blocker-search';
import { usePinnableBlockers } from './pin-queries';
import { usePinTitle } from './use-pin-title';
import type { Pins, PinsView } from './use-pins';

export function PinList({ pins }: { readonly pins: PinsView }) {
  const { t } = useTranslation('document-control');
  const titleOf = usePinTitle();
  if (pins.pins.length === 0) {
    return <p className="text-text-muted">{t(pins.showClosed ? 'pins.emptyAll' : 'pins.empty')}</p>;
  }
  return (
    <ul className="flex flex-col divide-y divide-divider">
      {pins.pins.map((pin) => (
        <li key={pin.id}>
          <button
            type="button"
            aria-current={pin.id === pins.chosen?.id ? 'true' : undefined}
            // While a place is being chosen, choosing a pin would throw it away.
            disabled={pins.isPlacing}
            onClick={() => {
              pins.showOnSheet(pin);
            }}
            className="flex min-h-11 w-full flex-col items-start gap-1 py-2 text-start -outline-offset-2 hover:bg-surface-2 aria-[current]:bg-surface-2"
          >
            <span className="flex flex-wrap items-center gap-2">
              <bdi className="font-medium">{pin.record.reference}</bdi>
              {pin.record.closed && <Badge>{t('pins.closed')}</Badge>}
              {!pin.record.closed && pin.status === 'needs_review' && (
                <Badge tone="warning">{t('pins.needsReview')}</Badge>
              )}
            </span>
            <bdi className="break-words">{titleOf(pin.record)}</bdi>
            <span className="text-sm text-text-muted">{t('pins.page', { page: pin.page })}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function PinsCard({ pins }: { readonly pins: Pins }) {
  const { t } = useTranslation('document-control');
  const headingId = useId();
  if (!pins.maySee) return null;
  const { query } = pins;
  return (
    <section aria-labelledby={headingId}>
      <Heading level={2} id={headingId} className="mb-3 text-lg">
        {t('pins.title')}
      </Heading>
      <Card>
        <div className="flex flex-col gap-3">
          <Listed pins={pins} />
          {query.data?.isCut && <p role="status">{t('pins.cut')}</p>}
          {/* Always there, so that what is put in it is announced. */}
          <p role="status" className="sr-only">
            {pins.notice && t(`pins.${pins.notice}`)}
          </p>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              className="size-5"
              checked={pins.showClosed}
              onChange={(event) => {
                pins.setShowClosed(event.target.checked);
              }}
            />
            {t('pins.showClosed')}
          </label>
          {pins.mayAdd && !pins.isPlacing && <AddPin pins={pins} />}
        </div>
      </Card>
    </section>
  );
}

/** The list, or why there is none yet. */
function Listed({ pins }: { readonly pins: Pins }) {
  const { t } = useTranslation('document-control');
  const { query } = pins;
  if (query.data) return <PinList pins={pins} />;
  if (!query.error) return <Skeleton />;
  return (
    <ErrorState
      title={t('pins.loadFailed')}
      error={query.error}
      onRetry={() => void query.refetch()}
      headingLevel={3}
    />
  );
}

/** Which blocker: asked only once the person wants to add a pin. */
function AddPin({ pins }: { readonly pins: Pins }) {
  const { t } = useTranslation('document-control');
  const titleOf = usePinTitle();
  const user = useSignedInUser();
  const [isChoosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState('');
  const [search, setSearch] = useState('');
  const blockers = usePinnableBlockers(pins.scope, pins.projectId, isChoosing, search);

  if (!isChoosing) {
    return (
      <Button
        variant="secondary"
        onClick={() => {
          setChoosing(true);
        }}
      >
        {t('pins.add')}
      </Button>
    );
  }
  if (!blockers.data) {
    return blockers.error ? (
      <ErrorState
        title={t('pins.blockersFailed')}
        error={blockers.error}
        onRetry={() => void blockers.refetch()}
        headingLevel={3}
      />
    ) : (
      <Skeleton />
    );
  }
  // As the server judges it: a company that is a party to the blocker, and one pin to a record.
  const pinned = new Set(pins.pins.map((pin) => pin.record.id));
  const open = blockers.data.blockers.filter(
    (blocker) =>
      !pinned.has(blocker.id) &&
      [
        blocker.ownerOrgId,
        blocker.blockedOrgId,
        blocker.blockingOrgId,
        blocker.proxyOrgId,
      ].includes(user.organisationId),
  );
  const record = open.find((blocker) => blocker.id === chosen);

  return (
    <div className="flex flex-col gap-3">
      {(blockers.data.isCut || search !== '') && (
        <BlockerSearch isCut={blockers.data.isCut} onSearch={setSearch} />
      )}
      {open.length === 0 ? (
        <p role="status">{t(search === '' ? 'pins.nothingToPin' : 'pins.nothingFound')}</p>
      ) : (
        <Select
          label={t('pins.blocker')}
          placeholder={t('pins.choose')}
          value={chosen}
          onChange={(event) => {
            setChosen(event.target.value);
          }}
          options={open.map((blocker) => ({
            value: blocker.id,
            label: `${blocker.ref} · ${titleOf(blocker)}`,
          }))}
        />
      )}
      <div className="flex flex-wrap gap-2">
        {open.length > 0 && (
          <Button
            disabled={!record}
            onClick={() => {
              if (!record) return;
              setChoosing(false);
              setChosen('');
              setSearch('');
              pins.startAdding(record.id, record.ref);
            }}
          >
            {t('pins.place')}
          </Button>
        )}
        <Button
          variant="secondary"
          onClick={() => {
            setChoosing(false);
          }}
        >
          {t('pins.cancel')}
        </Button>
      </div>
    </div>
  );
}
