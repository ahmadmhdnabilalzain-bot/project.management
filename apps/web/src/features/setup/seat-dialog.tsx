import type { ListedSeat, Member, SeatCompany } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useAssignableRoles, useSeatChange } from './queries';
import { useRoleName } from './role-name';

/** Adding a person with their first roles, or giving a seated person one more (`seat`). */
export function SeatDialog({
  projectId,
  participantId,
  seat,
  candidates,
  onClose,
}: {
  readonly projectId: string;
  readonly participantId: string;
  readonly seat?: ListedSeat;
  /** Members of the company who have no seat yet. */
  readonly candidates: readonly Member[];
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('setup');
  const form = useId();
  const user = useSignedInUser();
  const roleName = useRoleName();
  const change = useSeatChange(user, projectId, participantId);
  const [chosenUser, setUser] = useState('');
  const userId = seat?.userId ?? chosenUser;
  const offered = useAssignableRoles(user, projectId, participantId, userId);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [isAsked, setAsked] = useState(false);
  const picked = offered.data?.filter((role) => chosen.includes(role.roleKey)) ?? [];
  const isLimited = offered.data?.some((role) => role.needsDisciplines || role.needsLocations);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setAsked(true);
    if (userId === '' || picked.length === 0 || change.isPending) return;
    const roles: SeatCompany['roles'] = picked.map((role) => ({
      roleKey: role.roleKey,
      abacConditions: {
        ...(role.needsDisciplines ? { disciplines: 'all' as const } : {}),
        ...(role.needsLocations ? { locations: 'all' as const } : {}),
      },
    }));
    change.mutate(seat ? { give: seat.projectMemberId, roles } : { seat: { userId, roles } }, {
      onSuccess: onClose,
    });
  };

  return (
    <Dialog
      isOpen
      title={seat ? t('seatForm.roleTitle', { name: seat.displayName }) : t('seatForm.addTitle')}
      onClose={onClose}
      isDismissible={!change.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={change.isPending}>
            {t('actions.save')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {change.error !== null && (
          <ErrorState title={t('failed')} error={change.error} headingLevel={3} />
        )}
        {!seat &&
          (candidates.length === 0 ? (
            <p>{t('seatForm.nobody')}</p>
          ) : (
            <Select
              label={t('seatForm.person')}
              value={chosenUser}
              required
              placeholder={t('appoint.choose')}
              options={candidates.map((one) => ({ value: one.userId, label: one.displayName }))}
              onChange={(event) => {
                setUser(event.target.value);
                setChosen([]);
              }}
            />
          ))}
        {isAsked && (userId === '' || picked.length === 0) && (
          <p role="alert" className="text-sm text-critical">
            {t('seatForm.missing')}
          </p>
        )}
        {offered.error && offered.data === undefined && (
          <ErrorState error={offered.error} headingLevel={3} />
        )}
        {userId !== '' && offered.isPending && <Skeleton />}
        {offered.data?.length === 0 && <p>{t('seatForm.nothing')}</p>}
        {offered.data !== undefined && offered.data.length > 0 && (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-sm font-medium">{t('seatForm.roles')}</legend>
            {isLimited && <p className="text-sm text-text-muted">{t('seatForm.everywhere')}</p>}
            <div className="grid max-h-56 grid-cols-1 gap-x-4 overflow-y-auto sm:grid-cols-2">
              {offered.data.map((role) => (
                <label key={role.roleKey} className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={chosen.includes(role.roleKey)}
                    onChange={() => {
                      setChosen((now) =>
                        now.includes(role.roleKey)
                          ? now.filter((one) => one !== role.roleKey)
                          : [...now, role.roleKey],
                      );
                    }}
                  />
                  <span>
                    {roleName(role.roleKey)}
                    {(role.needsDisciplines || role.needsLocations) && ' *'}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </form>
    </Dialog>
  );
}
