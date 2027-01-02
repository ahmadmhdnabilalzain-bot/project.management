import { COMPANY_STAFF_ROLE_KEYS, type CompanyStaffRoleKey, type Member } from '@pm/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useCompanyRoleChange, useGivableRoles } from './company-role-queries';

/**
 * The staff roles of one colleague. A role is shown when the server allows it in this company, or
 * when it is held already, so that it can always be taken away.
 */
export function CompanyRolesDialog({
  companyId,
  member,
  onClose,
}: {
  readonly companyId: string;
  readonly member: Member;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('setup');
  const user = useSignedInUser();
  const givable = useGivableRoles(user, companyId);
  const change = useCompanyRoleChange(user, companyId);
  const formId = useId();
  const held = new Set<string>(member.companyRoles);
  // Only what this person changed here: a role somebody else gives meanwhile is not taken back.
  const [toggled, setToggled] = useState<ReadonlyMap<CompanyStaffRoleKey, boolean>>(new Map());
  const isWanted = (role: CompanyStaffRoleKey) => toggled.get(role) ?? held.has(role);
  const shown = COMPANY_STAFF_ROLE_KEYS.filter(
    (role) => held.has(role) || givable.data?.includes(role),
  );

  const save = () => {
    // Compared with the member as last read: a retry asks only for what is still to be done.
    const give = shown.filter((role) => isWanted(role) && !held.has(role));
    const take = shown.filter((role) => !isWanted(role) && held.has(role));
    change.mutate({ member, give, take }, { onSuccess: onClose });
  };
  const toggle = (role: CompanyStaffRoleKey) => {
    const wanted = !isWanted(role);
    setToggled((now) => {
      const next = new Map(now);
      if (wanted === held.has(role)) next.delete(role);
      else next.set(role, wanted);
      return next;
    });
  };

  return (
    <Dialog
      isOpen
      title={t('companyRoles.title', { name: member.displayName })}
      description={t('companyRoles.note')}
      onClose={onClose}
      isDismissible={!change.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={change.isPending}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" form={formId} isLoading={change.isPending}>
            {t('actions.save')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        {change.error !== null && (
          <ErrorState title={t('failed')} error={change.error} headingLevel={3} />
        )}
        {givable.error && givable.data === undefined && (
          <ErrorState
            error={givable.error}
            onRetry={() => void givable.refetch()}
            headingLevel={3}
          />
        )}
        {givable.isPending && <Skeleton />}
        {!givable.isPending && givable.data !== undefined && shown.length === 0 && (
          <p>{t('companyRoles.noneFits')}</p>
        )}
        {shown.length > 0 && (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-sm font-medium">{t('companyRoles.legend')}</legend>
            {shown.map((role) => (
              <label key={role} className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={isWanted(role)}
                  onChange={() => {
                    toggle(role);
                  }}
                />
                {t(`roles.${role}`)}
              </label>
            ))}
          </fieldset>
        )}
      </form>
    </Dialog>
  );
}
