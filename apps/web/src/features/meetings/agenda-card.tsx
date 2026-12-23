import type { MeetingPageResponse } from '@pm/contracts';
import { useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { useMeetingCommand } from './meeting-queries';
import { useLocalTitle } from './meeting-text';

interface Props {
  readonly projectId: string;
  readonly meeting: MeetingPageResponse;
}

export function AgendaCard({ projectId, meeting }: Props) {
  const { t } = useTranslation('meetings');
  const titleOf = useLocalTitle();
  const canAdd = meeting.actions.includes('addAgendaItem');
  // Before it is issued only the chair sees the items.
  const isHidden = !canAdd && meeting.status === 'scheduled';
  return (
    <Card title={t('agenda.title')}>
      {meeting.agenda.length === 0 ? (
        <p className="text-text-muted">{t(isHidden ? 'agenda.hidden' : 'agenda.empty')}</p>
      ) : (
        <ol className="flex flex-col">
          {meeting.agenda.map((item, index) => (
            <li
              key={item.id}
              className="flex items-baseline gap-3 border-b border-divider py-2 last:border-b-0"
            >
              <span aria-hidden="true" className="w-6 shrink-0 text-end text-text-muted">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1">
                <bdi>{titleOf(item)}</bdi>
              </span>
              {item.timeMin !== null && (
                <span className="shrink-0 text-sm text-text-muted">
                  {t('agenda.duration', { count: item.timeMin })}
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      {canAdd && <AddItem projectId={projectId} meeting={meeting} />}
    </Card>
  );
}

function AddItem({ projectId, meeting }: Props) {
  const { t } = useTranslation('meetings');
  const user = useSignedInUser();
  const command = useMeetingCommand(user, projectId);
  const [titleEn, setTitleEn] = useState('');
  const [titleAr, setTitleAr] = useState('');
  const [minutes, setMinutes] = useState('');
  const [errors, setErrors] = useState<{ title?: string; minutes?: string }>({});

  const add = (event: SyntheticEvent) => {
    event.preventDefault();
    const timeMin = minutes === '' ? null : Number(minutes);
    const found = {
      ...(titleEn.trim() === '' && titleAr.trim() === '' ? { title: t('agenda.titleNeeded') } : {}),
      ...(timeMin === null || (Number.isInteger(timeMin) && timeMin >= 1 && timeMin <= 480)
        ? {}
        : { minutes: t('agenda.minutesRange') }),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const body = { titleEn: titleEn.trim() || null, titleAr: titleAr.trim() || null, timeMin };
    command.mutate(
      { command: 'addAgendaItem', body, meeting },
      {
        onSuccess: () => {
          setTitleEn('');
          setTitleAr('');
          setMinutes('');
        },
      },
    );
  };

  return (
    <form
      noValidate
      onSubmit={add}
      className="mt-4 flex flex-col gap-3 border-t border-divider pt-4"
    >
      {command.error && <CommandError error={command.error} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label={t('agenda.itemEn')}
          value={titleEn}
          error={errors.title}
          dir="ltr"
          lang="en"
          maxLength={200}
          onChange={(event) => {
            setTitleEn(event.target.value);
          }}
        />
        <TextField
          label={t('agenda.itemAr')}
          value={titleAr}
          dir="rtl"
          lang="ar"
          maxLength={200}
          onChange={(event) => {
            setTitleAr(event.target.value);
          }}
        />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          type="number"
          inputMode="numeric"
          label={t('agenda.minutes')}
          value={minutes}
          error={errors.minutes}
          min={1}
          max={480}
          onChange={(event) => {
            setMinutes(event.target.value);
          }}
        />
        <Button type="submit" variant="secondary" isLoading={command.isPending}>
          {t('agenda.add')}
        </Button>
      </div>
    </form>
  );
}
