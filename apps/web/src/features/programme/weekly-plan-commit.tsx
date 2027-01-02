import type { Programme, WeeklyPlan } from '@pm/contracts';
import { useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useName } from './names';
import { useCommitActivity } from './weekly-plan-queries';

/** Committing one company to one activity in the week shown. */
export function CommitForm({
  programme,
  plan,
}: {
  readonly programme: Programme;
  readonly plan: WeeklyPlan;
}) {
  const { t } = useTranslation('programme');
  const name = useName();
  const user = useSignedInUser();
  const commit = useCommitActivity(user, programme.projectId);
  // A new round is a new form: what was saved is no longer something typed.
  const [round, setRound] = useState(0);
  const [activityId, setActivityId] = useState('');
  const [companyOrgId, setCompanyOrgId] = useState('');
  const [note, setNote] = useState('');
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (activityId === '' || companyOrgId === '') return;
    const trimmed = note.trim();
    const body = {
      week: plan.weekStart,
      activityId,
      companyOrgId,
      ...(trimmed === '' ? {} : { note: trimmed }),
    };
    commit.mutate(
      { body, round },
      {
        onSuccess: () => {
          setActivityId('');
          setNote('');
          setRound((before) => before + 1);
        },
      },
    );
  };
  return (
    <form key={round} onSubmit={submit} className="grid gap-3">
      <h3 className="font-semibold">{t('weeklyPlan.add')}</h3>
      {commit.error && (
        <ErrorState title={t('weeklyPlan.saveFailed')} error={commit.error} headingLevel={4} />
      )}
      <Select
        required
        label={t('weeklyPlan.activity')}
        placeholder={t('weeklyPlan.choose')}
        value={activityId}
        onChange={(event) => {
          setActivityId(event.target.value);
        }}
        options={programme.activities
          .filter((activity) => activity.status !== 'done')
          .map((activity) => ({
            value: activity.id,
            label: `${activity.code} ${name(activity)}`,
          }))}
      />
      <Select
        required
        label={t('weeklyPlan.company')}
        placeholder={t('weeklyPlan.choose')}
        value={companyOrgId}
        onChange={(event) => {
          setCompanyOrgId(event.target.value);
        }}
        options={plan.contractors.map((company) => ({
          value: company.orgId,
          label: name(company),
        }))}
      />
      <TextField
        maxLength={200}
        label={t('weeklyPlan.note')}
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
      <Button type="submit" isLoading={commit.isPending} className="justify-self-start">
        {t('weeklyPlan.commit')}
      </Button>
    </form>
  );
}
