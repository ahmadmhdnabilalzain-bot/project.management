/** Every action of every meeting, and the whole course of one. */
import { Button } from '../../../components/ui/button';
import { withNamespace } from '../../../i18n/lazy-namespace';
import type { PageProps } from '../define-area';
import { Facts, RecordLink, Register, ShowcaseHeader, Timeline } from '../ui';
import { useUrlState } from '../ui/url-state';
import { useViewer } from '../viewer';
import { ActionPill, SitePicture, useActions, usePersonaId, useWords } from './common';
import { useOperations } from './data';
import { communicationStrings } from './locales';
import type { Action } from './model';

const VIEWS = ['all', 'mine', 'company', 'today', 'overdue', 'flagged'] as const;

function rank(a: Action): number {
  if (a.state === 'check_today') return 0;
  if (a.state === 'flagged' || a.state === 'not_done' || a.isOverdue) return 1;
  return a.state === 'accepted' ? 3 : 2;
}

function Course({ action }: { readonly action: Action }) {
  const words = useWords();
  const { t, when, person, pick, gender } = words;
  const meeting = useOperations().meetings.find((m) => m.id === action.meeting);
  const newDate =
    action.newDueDay === null
      ? undefined
      : t('newDateWas', { date: when(action.newDueDay), was: when(action.saidDueDay) });
  const isMoved = action.checked !== null || action.newDueDay !== null;
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader
        title={`${action.code} · ${pick(action.title, action.titleAr)}`}
        subtitle={<ActionPill state={action.state} />}
        breadcrumbs={[{ label: t('actions') }, { label: action.code }]}
      />
      <Facts
        facts={[
          {
            label: t('saidIn'),
            value: (
              <RecordLink to={`communication/minutes/${action.meeting}`}>
                {meeting?.number ?? action.meeting}
              </RecordLink>
            ),
          },
          { label: t('owner'), value: person(action.owner) },
          { label: t('checker'), value: person(action.checker) },
          { label: t('due'), value: when(action.saidDueDay) },
          {
            label: t('checkOn'),
            value:
              action.checkDay === null
                ? '—'
                : t('checkBy', { day: when(action.checkDay), who: person(action.checker) }),
          },
          ...(newDate ? [{ label: t('newDate'), value: newDate }] : []),
          ...(action.checked ? [{ label: t('checkedOn'), value: when(action.checked.day) }] : []),
          ...(isMoved && action.nextCheckDay !== null
            ? [{ label: t('nextCheck'), value: when(action.nextCheckDay) }]
            : []),
        ]}
      />
      {action.steps.length > 0 && (
        <Timeline
          steps={action.steps.map((step, index) => ({
            id: `${step.kind}-${String(index)}`,
            when: when(step.day),
            // A woman's step has its own Arabic verb, under the same key with `_female`.
            title: t(`step.${step.kind}${gender(step.by)}` as `step.${typeof step.kind}`, {
              who: person(step.by),
              owner: person(action.owner),
            }),
            note: (step.note ?? step.picture ?? (step.kind === 'new_date' ? newDate : null)) && (
              <span className="flex flex-col gap-2">
                {step.kind === 'new_date' && newDate && (
                  <span>{`${t('newDate')}: ${newDate}`}</span>
                )}
                {step.note && <span>{pick(step.note, step.note_ar)}</span>}
                {step.picture && <SitePicture />}
              </span>
            ),
          }))}
        />
      )}
    </div>
  );
}

function ActionsRegister() {
  const { t, day, when, person, pick, companyOfPerson } = useWords();
  const actions = useActions();
  const me = usePersonaId();
  const companyId = useViewer()?.companyId;
  const [url, change] = useUrlState();
  const view = VIEWS.find((v) => v === url['view']) ?? 'all';
  const inView: Record<(typeof VIEWS)[number], (a: Action) => boolean> = {
    all: () => true,
    mine: (a) => (a.owner === me || a.checker === me) && a.state !== 'accepted',
    company: (a) => companyOfPerson(a.owner) === companyId && a.state !== 'accepted',
    today: (a) => a.state === 'check_today',
    overdue: (a) => a.isOverdue,
    flagged: (a) => a.state === 'flagged',
  };
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('actions')} description={t('actionsHint')} />
      <div className="flex flex-wrap gap-2" role="group" aria-label={t('views')}>
        {VIEWS.map((each) => (
          <Button
            key={each}
            variant={view === each ? 'primary' : 'secondary'}
            aria-pressed={view === each}
            onClick={() => {
              change({ view: each === 'all' ? '' : each });
            }}
          >
            {`${t(`view.${each}`)} (${String(actions.filter(inView[each]).length)})`}
          </Button>
        ))}
      </div>
      <Register
        caption={t('actions')}
        // Checked today and late come first; what was accepted comes last, newest first.
        rows={actions
          .filter(inView[view])
          .toSorted(
            (a, b) =>
              rank(a) - rank(b) ||
              (a.state === 'accepted'
                ? b.dueDay - a.dueDay
                : (a.nextCheckDay ?? Number.MAX_SAFE_INTEGER) -
                  (b.nextCheckDay ?? Number.MAX_SAFE_INTEGER)),
          )}
        getRowId={(a) => a.code}
        searchText={(a) => `${a.code} ${a.title} ${a.titleAr} ${person(a.owner)}`}
        columns={[
          {
            key: 'code',
            header: t('number'),
            cell: (a) => <RecordLink to={`communication/actions/${a.code}`}>{a.code}</RecordLink>,
            sortBy: (a) => a.code,
          },
          {
            key: 'title',
            header: t('action'),
            cell: (a) => pick(a.title, a.titleAr),
          },
          {
            key: 'owner',
            header: t('owner'),
            cell: (a) => person(a.owner),
            sortBy: (a) => person(a.owner),
          },
          {
            key: 'due',
            header: t('byWhen'),
            cell: (a) => (
              <span className="flex flex-col">
                <span className="whitespace-nowrap">{day(a.dueDay)}</span>
                {a.newDueDay !== null && (
                  <span className="text-xs text-text-muted">
                    {t('was', { date: day(a.saidDueDay) })}
                  </span>
                )}
              </span>
            ),
            sortBy: (a) => a.dueDay,
          },
          {
            key: 'check',
            header: t('checkOn'),
            cell: (a) =>
              a.nextCheckDay === null ? (
                '—'
              ) : (
                <span className="flex flex-col">
                  <span className="whitespace-nowrap">{when(a.nextCheckDay)}</span>
                  <span className="text-xs text-text-muted">{person(a.checker)}</span>
                </span>
              ),
            sortBy: (a) => a.nextCheckDay ?? Number.MAX_SAFE_INTEGER,
          },
          {
            key: 'state',
            header: t('status'),
            cell: (a) => (
              <span className="whitespace-nowrap">
                <ActionPill state={a.state} />
              </span>
            ),
            sortBy: (a) => a.state,
          },
        ]}
      />
    </div>
  );
}

function Page({ recordId }: PageProps) {
  const action = useActions().find((a) => a.code === recordId);
  return action ? <Course action={action} /> : <ActionsRegister />;
}

export const ActionsPage = withNamespace('showcase-communication', communicationStrings, Page);
