/** Every action of every meeting, and the whole course of one. */
import { Button } from '../../../components/ui/button';
import { withNamespace } from '../../../i18n/lazy-namespace';
import type { PageProps } from '../define-area';
import { Facts, RecordLink, Register, ShowcaseHeader, StatusPill, Timeline } from '../ui';
import { useUrlState } from '../ui/url-state';
import { useViewer } from '../viewer';
import { ActionPill, SitePicture, useActions, usePersonaId, useWords } from './common';
import { useOperations } from './data';
import { communicationStrings } from './locales';
import type { Action } from './model';

const VIEWS = ['all', 'mine', 'company', 'today', 'overdue', 'flagged'] as const;

function Course({ action }: { readonly action: Action }) {
  const words = useWords();
  const { t, day, weekday, person, pick } = words;
  const meeting = useOperations().meetings.find((m) => m.id === action.meeting);
  const finished = action.state === 'done' || action.state === 'accepted';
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
          { label: t('due'), value: `${weekday(action.dueDay)} ${day(action.dueDay)}` },
          {
            label: t('checkedOn'),
            value: action.checked
              ? t('checkedBy', {
                  day: `${weekday(action.checked.day)} ${day(action.checked.day)}`,
                  who: person(action.checked.by),
                })
              : action.checkDay !== null && action.checkDay >= 0 && !finished
                ? t('toCheck', { day: `${weekday(action.checkDay)} ${day(action.checkDay)}` })
                : '—',
          },
        ]}
      />
      {action.steps.length > 0 && (
        <Timeline
          steps={action.steps.map((step, index) => ({
            id: `${step.kind}-${String(index)}`,
            when: `${weekday(step.day)} ${day(step.day)}`,
            title: t(`step.${step.kind}`, {
              who: person(step.by),
              owner: person(action.owner),
            }),
            note: (step.note ?? step.picture) && (
              <span className="flex flex-col gap-2">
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
  const { t, day, person, pick, companyOfPerson } = useWords();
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
        // The whole courses come first, to be found at once.
        rows={actions
          .filter(inView[view])
          .toSorted((a, b) => Number(b.featured) - Number(a.featured))}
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
            cell: (a) => (
              <span className="flex flex-wrap items-center gap-2">
                {pick(a.title, a.titleAr)}
                {a.featured && <StatusPill tone="info">{t('fullCourse')}</StatusPill>}
              </span>
            ),
          },
          {
            key: 'owner',
            header: t('owner'),
            cell: (a) => person(a.owner),
            sortBy: (a) => person(a.owner),
          },
          { key: 'due', header: t('due'), cell: (a) => day(a.dueDay), sortBy: (a) => a.dueDay },
          {
            key: 'state',
            header: t('status'),
            cell: (a) => <ActionPill state={a.state} />,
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
