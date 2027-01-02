import type { Programme, ProgrammeComparison, ProgrammeVersion } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Skeleton, TextField } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { useName } from './names';
import { PROGRAMME_PERMISSIONS } from './permissions';
import {
  useProgrammeComparison,
  useProgrammeVersions,
  useSaveProgrammeVersion,
} from './version-queries';

type Compared = ProgrammeComparison['activities'][number];

function useDay(): (date: string | null) => string {
  const format = useFormatters();
  return (date) => (date === null ? '—' : format.date(new Date(date)));
}

/** Saving the programme as it stands, and seeing what has moved since. */
export function VersionsDialog({
  programme,
  onClose,
}: {
  readonly programme: Programme;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('programme');
  const user = useSignedInUser();
  const can = useCan();
  const versions = useProgrammeVersions(user, programme.projectId);
  const [compared, setCompared] = useState<string>();
  return (
    <Dialog isOpen onClose={onClose} title={t('versions.title')}>
      <div className="grid gap-6">
        {can(PROGRAMME_PERMISSIONS.edit) && !programme.isOwnCompanyView && (
          <Save projectId={programme.projectId} />
        )}
        {versions.error && (
          <ErrorState
            title={t('versions.loadFailed')}
            error={versions.error}
            onRetry={() => void versions.refetch()}
            headingLevel={3}
          />
        )}
        {versions.isPending && <Skeleton />}
        {versions.data?.length === 0 && <p className="text-sm">{t('versions.none')}</p>}
        {versions.data !== undefined && versions.data.length > 0 && (
          <ul className="grid gap-3">
            {versions.data.map((version) => (
              <Version
                key={version.id}
                version={version}
                onCompare={() => {
                  setCompared(version.id);
                }}
              />
            ))}
          </ul>
        )}
        {compared !== undefined && (
          <Comparison projectId={programme.projectId} versionId={compared} />
        )}
      </div>
    </Dialog>
  );
}

function Save({ projectId }: { readonly projectId: string }) {
  const { t } = useTranslation('programme');
  const user = useSignedInUser();
  const save = useSaveProgrammeVersion(user, projectId);
  const form = useId();
  const [name, setName] = useState('');
  // A saved name is no longer something typed: a new field, so that closing does not ask.
  const [round, setRound] = useState(0);
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (name.trim() === '') return;
    save.mutate(name.trim(), {
      onSuccess: () => {
        setName('');
        setRound((before) => before + 1);
      },
    });
  };
  return (
    <form id={form} onSubmit={submit} className="grid gap-3">
      {save.error && (
        <ErrorState title={t('versions.saveFailed')} error={save.error} headingLevel={3} />
      )}
      <TextField
        key={round}
        required
        maxLength={80}
        label={t('versions.name')}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <Button type="submit" isLoading={save.isPending} className="justify-self-start">
        {t('versions.save')}
      </Button>
    </form>
  );
}

function Version({
  version,
  onCompare,
}: {
  readonly version: ProgrammeVersion;
  readonly onCompare: () => void;
}) {
  const { t } = useTranslation('programme');
  const format = useFormatters();
  const day = useDay();
  const label = { number: format.number(version.number), name: version.name };
  return (
    <li className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <p className="font-semibold break-words">{t('versions.label', label)}</p>
        <p className="text-sm text-text-muted">
          {t('versions.facts', {
            saved: day(version.savedAt),
            finish: day(version.projectFinish),
          })}
        </p>
      </div>
      <Button variant="secondary" aria-label={t('versions.compareWith', label)} onClick={onCompare}>
        {t('versions.compare')}
      </Button>
    </li>
  );
}

function Comparison({
  projectId,
  versionId,
}: {
  readonly projectId: string;
  readonly versionId: string;
}) {
  const { t } = useTranslation('programme');
  const user = useSignedInUser();
  const comparison = useProgrammeComparison(user, projectId, versionId);
  const day = useDay();
  const heading = useId();
  if (comparison.error) {
    return (
      <ErrorState
        title={t('versions.compareFailed')}
        error={comparison.error}
        onRetry={() => void comparison.refetch()}
        headingLevel={3}
      />
    );
  }
  if (comparison.data === undefined) return <Skeleton />;
  const { version, projectFinish, activities } = comparison.data;
  const changed = activities.filter((activity) => activity.movement !== 'same');
  const unmoved = activities.length - changed.length;
  return (
    <section aria-labelledby={heading} className="grid gap-3">
      <h3 id={heading} className="font-semibold">
        {t('versions.changes')}
      </h3>
      <p className="text-sm">
        {t('versions.projectFinish', {
          saved: day(version.projectFinish),
          now: day(projectFinish),
        })}
      </p>
      {changed.length > 0 && (
        <ul aria-labelledby={heading} className="grid gap-3">
          {changed.map((activity) => (
            <Change key={activity.activityId} activity={activity} />
          ))}
        </ul>
      )}
      {unmoved > 0 && (
        <p className="text-sm text-text-muted">{t('versions.unmoved', { count: unmoved })}</p>
      )}
    </section>
  );
}

function Change({ activity }: { readonly activity: Compared }) {
  const { t } = useTranslation('programme');
  const name = useName();
  const day = useDay();
  const moved = (side: 'start' | 'finish', days: number | null) =>
    days === null || days === 0
      ? null
      : t(`versions.${side}${days > 0 ? 'Later' : 'Earlier'}`, { count: Math.abs(days) });
  const facts =
    activity.movement === 'moved'
      ? [moved('start', activity.startMovedDays), moved('finish', activity.finishMovedDays)]
      : [t(`versions.${activity.movement === 'added' ? 'added' : 'removed'}`)];
  return (
    <li className="border-s-2 border-border ps-3">
      <p className="break-words">
        <span className="font-semibold">{activity.code}</span> {name(activity)}
      </p>
      <p className="text-sm">{facts.filter((fact) => fact !== null).join(', ')}</p>
      <p className="text-sm text-text-muted">
        {t('versions.dates', {
          savedStart: day(activity.savedStart),
          savedFinish: day(activity.savedFinish),
          start: day(activity.start),
          finish: day(activity.finish),
        })}
      </p>
    </li>
  );
}
