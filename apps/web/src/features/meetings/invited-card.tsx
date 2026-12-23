import { ATTENDANCE_VALUES, type MeetingPageResponse } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, Select } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { useRecordAttendance } from './meeting-queries';
import { useCompanyName } from './meeting-text';

type Attendee = MeetingPageResponse['attendees'][number];
type Attendance = (typeof ATTENDANCE_VALUES)[number];

/** Who is asked to come, by company; and for the chair, who came. */
export function InvitedCard({
  projectId,
  meeting,
}: {
  readonly projectId: string;
  readonly meeting: MeetingPageResponse;
}) {
  const { t } = useTranslation('meetings');
  const companyName = useCompanyName();
  const user = useSignedInUser();
  const record = useRecordAttendance(user, projectId);
  const canRecord = meeting.actions.includes('recordAttendance');
  const [chosen, setChosen] = useState<Readonly<Record<string, Attendance>>>({});
  const entries = Object.entries(chosen).map(([attendeeId, attendance]) => ({
    attendeeId,
    attendance,
  }));
  const who = (attendee: Attendee): string => {
    if (attendee.userId === null) return t('invited.wholeCompany');
    // A name of another company is never sent; that a person is meant still shows.
    return attendee.personName ?? t('invited.namedPerson');
  };

  return (
    <Card title={t('invited.title')}>
      <ul className="flex flex-col">
        {meeting.attendees.map((attendee) => {
          const company = companyName(attendee.organisationName);
          const value = chosen[attendee.id] ?? attendee.attendance ?? '';
          return (
            <li
              key={attendee.id}
              className="flex flex-wrap items-center justify-between gap-3 border-b border-divider py-2 last:border-b-0"
            >
              <span className="min-w-0">
                <span className="block font-medium">
                  <bdi>{company}</bdi>
                </span>
                <span className="block text-sm text-text-muted">
                  <bdi>{who(attendee)}</bdi>
                  {attendee.isCaller && ` (${t('invited.you')})`}
                  {attendee.roleLabel && (
                    <>
                      {' · '}
                      <bdi>{attendee.roleLabel}</bdi>
                    </>
                  )}
                </span>
              </span>
              {canRecord ? (
                <Select
                  isLabelHidden
                  label={t('invited.attendance', { name: `${company}, ${who(attendee)}` })}
                  value={value}
                  placeholder={t('invited.notRecorded')}
                  options={ATTENDANCE_VALUES.map((option) => ({
                    value: option,
                    label: t(`attendance.${option}`),
                  }))}
                  className="w-full sm:w-56"
                  onChange={(event) => {
                    record.reset();
                    const next = event.target.value as Attendance | '';
                    const { [attendee.id]: _dropped, ...rest } = chosen;
                    setChosen(next === '' ? rest : { ...rest, [attendee.id]: next });
                  }}
                />
              ) : (
                attendee.attendance && (
                  <span className="text-sm">{t(`attendance.${attendee.attendance}`)}</span>
                )
              )}
            </li>
          );
        })}
      </ul>
      {canRecord && (
        <div className="mt-3 flex flex-col items-start gap-3">
          {record.error && <CommandError error={record.error} />}
          <Button
            variant="secondary"
            disabled={entries.length === 0}
            isLoading={record.isPending}
            onClick={() => {
              record.mutate(
                { meeting, body: { entries } },
                {
                  onSuccess: () => {
                    setChosen({});
                  },
                },
              );
            }}
          >
            {t('invited.save')}
          </Button>
          <p role="status" className="text-sm text-text-muted">
            {record.isSuccess ? t('invited.saved') : ''}
          </p>
        </div>
      )}
    </Card>
  );
}
