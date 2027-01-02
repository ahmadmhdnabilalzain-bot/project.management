import {
  PTW_TEAM_ROLES,
  type PermitChoices,
  type PermitDetail,
  type PutPermitTeam,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, Select } from '../../components/ui';
import type { PermitCommand } from './permit-commands';

type Member = PutPermitTeam['members'][number];

const personOf = (one: { workerId?: string | null; userId?: string | null }) =>
  one.workerId ?? one.userId ?? '';

/** Who does the work and in which part. Each change sends the whole list. */
export function Team({
  permit,
  people,
  isBusy,
  onRun,
}: {
  readonly permit: PermitDetail;
  readonly people: PermitChoices['people'];
  readonly isBusy: boolean;
  readonly onRun: (command: PermitCommand) => void;
}) {
  const { t } = useTranslation('hse');
  const [person, setPerson] = useState('');
  const [role, setRole] = useState('team');
  const canChange = permit.actions.includes('edit');
  const team = permit.team ?? [];
  const members: Member[] = team.map((one) => ({
    ...(one.workerId === null ? { userId: one.userId ?? '' } : { workerId: one.workerId }),
    employerOrgId: one.employerOrgId,
    role: one.role,
  }));

  const add = () => {
    const chosen = people.find((one) => personOf(one) === person);
    const part = PTW_TEAM_ROLES.find((one) => one === role);
    if (!chosen || !part) return;
    onRun({
      kind: 'team',
      members: [
        ...members,
        {
          ...(chosen.workerId === null
            ? { userId: chosen.userId ?? '' }
            : { workerId: chosen.workerId }),
          employerOrgId: chosen.employerOrgId,
          role: part,
        },
      ],
    });
    setPerson('');
  };

  return (
    <Card title={t('permit.team')}>
      {team.length === 0 && <p className="text-text-muted">{t('permit.noTeam')}</p>}
      <ul>
        {team.map((one, index) => (
          <li
            key={`${personOf(one)}-${one.role}`}
            className="flex flex-wrap items-center justify-between gap-2 border-b border-divider py-2 last:border-b-0"
          >
            <span>
              <bdi>{one.name}</bdi> · {t(`permit.teamRole.${one.role}`)}
            </span>
            {canChange && (
              <Button
                variant="secondary"
                disabled={isBusy}
                onClick={() => {
                  onRun({ kind: 'team', members: members.filter((_, at) => at !== index) });
                }}
              >
                {t('permit.remove', { name: one.name ?? '' })}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {canChange && (
        <div className="mt-2 grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <Select
            label={t('permit.person')}
            value={person}
            placeholder={t('permit.choose')}
            options={people.map((one) => ({ value: personOf(one), label: one.name }))}
            onChange={(event) => {
              setPerson(event.target.value);
            }}
          />
          <Select
            label={t('permit.part')}
            value={role}
            options={PTW_TEAM_ROLES.map((value) => ({
              value,
              label: t(`permit.teamRole.${value}`),
            }))}
            onChange={(event) => {
              setRole(event.target.value);
            }}
          />
          <Button variant="secondary" disabled={person === '' || isBusy} onClick={add}>
            {t('permit.addPerson')}
          </Button>
        </div>
      )}
    </Card>
  );
}
