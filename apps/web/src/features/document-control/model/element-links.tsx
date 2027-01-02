/** What a model's elements are linked to: on the card of the pressed one, and as one list. */
import type { ModelLink } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  buttonStyles,
  Dialog,
  ErrorState,
  Select,
  Skeleton,
} from '../../../components/ui';
import { useCan } from '../../../shell/permissions';
import { useSignedInUser } from '../../auth/session-context';
import { RECORD_PATH } from '../../blockers/paths';
import { isPartyTo, usePinnableBlockers } from '../pins/pin-queries';
import { usePinTitle } from '../pins/use-pin-title';
import type { PickedElement } from './model-parts';
import type { ElementLinksView } from './use-element-links';

export function ElementLinks({
  links,
  element,
}: {
  readonly links: ElementLinksView;
  readonly element: PickedElement;
}) {
  const { t } = useTranslation('document-control');
  if (!links.maySee) return null;
  const mine = links.links.filter((link) => link.elementId === element.globalId);
  return (
    <div className="mt-4 border-t border-divider pt-3">
      <h3 className="font-semibold">{t('model.links.title')}</h3>
      <LinksState links={links} />
      {links.isRead &&
        (mine.length === 0 ? (
          <p className="text-text-muted">{t('model.links.none')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-divider">
            {mine.map((link) => (
              <Linked key={link.id} links={links} link={link} />
            ))}
          </ul>
        ))}
      {links.change.error && (
        <ErrorState
          title={t('model.links.saveFailed')}
          description=""
          error={links.change.error}
          headingLevel={3}
        />
      )}
      {links.mayAdd && <AddLink links={links} element={element} linked={mine} />}
    </div>
  );
}

/** Loading, or why there is nothing to show. */
function LinksState({ links }: { readonly links: ElementLinksView }) {
  const { t } = useTranslation('document-control');
  const { query } = links;
  if (links.isRead) return null;
  if (!query.error) return <Skeleton />;
  return (
    <ErrorState
      title={t('model.links.loadFailed')}
      error={query.error}
      onRetry={() => void query.refetch()}
      headingLevel={3}
    />
  );
}

function Linked({ links, link }: { readonly links: ElementLinksView; readonly link: ModelLink }) {
  const { t } = useTranslation('document-control');
  const can = useCan();
  const titleOf = usePinTitle();
  const [isAsking, setAsking] = useState(false);
  const { reference, closed, type, id } = link.record;
  const close = () => {
    setAsking(false);
  };
  return (
    <li className="flex flex-col items-start gap-1 py-2">
      <span className="flex flex-wrap items-center gap-2">
        <bdi className="font-medium">{reference}</bdi>
        {closed && <Badge>{t('model.links.closed')}</Badge>}
      </span>
      <bdi className="break-words">{titleOf(link.record)}</bdi>
      <span className="flex flex-wrap gap-2">
        {type === 'blocker' && can('blocker:view') && (
          <Link
            to={RECORD_PATH}
            params={{ projectId: links.projectId, blockerId: id }}
            className={buttonStyles('secondary', 'sm')}
          >
            {t('model.links.open')}
          </Link>
        )}
        {links.mayChange(link) && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setAsking(true);
            }}
          >
            {t('model.links.remove')}
          </Button>
        )}
      </span>
      <Dialog
        isOpen={isAsking}
        onClose={close}
        title={t('model.links.removeTitle')}
        description={t('model.links.removeBody')}
        footer={
          <>
            <Button variant="secondary" data-autofocus onClick={close}>
              {t('model.links.cancel')}
            </Button>
            <Button
              onClick={() => {
                close();
                links.change.mutate({ kind: 'remove', link });
              }}
            >
              {t('model.links.remove')}
            </Button>
          </>
        }
      />
    </li>
  );
}

/** Which blocker: asked only once the person wants to link one. */
function AddLink({
  links,
  element,
  linked,
}: {
  readonly links: ElementLinksView;
  readonly element: PickedElement;
  readonly linked: readonly ModelLink[];
}) {
  const { t } = useTranslation('document-control');
  const titleOf = usePinTitle();
  const user = useSignedInUser();
  const [isChoosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState('');
  const blockers = usePinnableBlockers(links.scope, links.projectId, isChoosing);

  if (!isChoosing) {
    return (
      <Button
        variant="secondary"
        size="sm"
        isLoading={links.change.isPending}
        onClick={() => {
          links.change.reset();
          setChoosing(true);
        }}
      >
        {t('model.links.add')}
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
  const done = new Set(linked.map((link) => link.record.id));
  const open = blockers.data.filter(
    (blocker) => !done.has(blocker.id) && isPartyTo(blocker, user.organisationId),
  );
  const record = open.find((blocker) => blocker.id === chosen);
  const leave = () => {
    setChoosing(false);
    setChosen('');
  };

  return (
    <div className="flex flex-col gap-3">
      {open.length === 0 ? (
        <p role="status">{t('model.links.nothingToLink')}</p>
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
            size="sm"
            disabled={!record}
            onClick={() => {
              if (!record) return;
              leave();
              links.change.mutate({
                kind: 'create',
                elementId: element.globalId,
                recordId: record.id,
              });
            }}
          >
            {t('model.links.save')}
          </Button>
        )}
        <Button variant="secondary" size="sm" onClick={leave}>
          {t('model.links.cancel')}
        </Button>
      </div>
    </div>
  );
}

/** Every link of the model, so that an element with a record is found without pressing each. */
export function LinkedElements({
  links,
  elements,
  isWhole,
  onPick,
}: {
  readonly links: ElementLinksView;
  readonly elements: () => readonly PickedElement[];
  /** Every part has arrived: only then can an element be said to be gone. */
  readonly isWhole: boolean;
  readonly onPick: (element: PickedElement) => void;
}) {
  const { t } = useTranslation('document-control');
  const titleOf = usePinTitle();
  const [isOpen, setOpen] = useState(false);
  const byId = useMemo(
    () => new Map((isOpen ? elements() : []).map((element) => [element.globalId, element])),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `isWhole` stands for what is read
    [isOpen, elements, isWhole],
  );
  if (!links.maySee || links.links.length === 0) return null;
  return (
    <details
      className="rounded-card border border-border p-4"
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary className="min-h-11 cursor-pointer font-semibold">
        {t('model.links.listTitle')}
      </summary>
      <ul className="max-h-64 overflow-y-auto">
        {links.links.map((link) => {
          const element = byId.get(link.elementId);
          return (
            <li key={link.id}>
              <button
                type="button"
                className="min-h-11 w-full text-start break-words underline disabled:no-underline"
                disabled={!element}
                onClick={() => {
                  if (element) onPick(element);
                }}
              >
                <bdi>{link.record.reference}</bdi> · <bdi>{titleOf(link.record)}</bdi>
              </button>
              {!element && isWhole && (
                <p className="text-text-muted">
                  {t('model.links.gone')} (<bdi>{link.elementId}</bdi>)
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {links.isCut && <p role="status">{t('model.links.cut')}</p>}
    </details>
  );
}
