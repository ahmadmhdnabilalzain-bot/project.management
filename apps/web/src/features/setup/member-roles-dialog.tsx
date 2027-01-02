import { APPOINTED_ROLES, type AppointedRole, type Member } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useCompanyRole } from './queries';

/**
 * The jobs a person holds in the company, given and taken one at a time. `offered` are the ones the
 * company's kind can use; a held one outside them can still be taken away.
 */
export function MemberRolesDialog({
  companyId,
  member,
  offered,
  onClose,
}: {
  readonly companyId: string;
  readonly member: Member;
  readonly offered: readonly AppointedRole[];
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('setup');
  const change = useCompanyRole(useSignedInUser(), companyId, member);
  const held: readonly string[] = member.companyRoles;
  const listed = APPOINTED_ROLES.filter((role) => offered.includes(role) || held.includes(role));

  return (
    <Dialog
      isOpen
      title={t('memberRoles.title', { name: member.displayName })}
      description={t('memberRoles.body')}
      onClose={onClose}
      isDismissible={!change.isPending}
      footer={
        <Button variant="secondary" onClick={onClose} disabled={change.isPending}>
          {t('memberRoles.done')}
        </Button>
      }
    >
      {change.error !== null && (
        <ErrorState title={t('failed')} error={change.error} headingLevel={3} />
      )}
      <ul className="flex flex-col gap-2">
        {listed.map((role) => {
          const isHeld = held.includes(role);
          const verb = t(isHeld ? 'memberRoles.take' : 'memberRoles.give');
          return (
            <li key={role} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm">{t(`roles.${role}`)}</span>
              <Button
                variant={isHeld ? 'quiet' : 'secondary'}
                size="sm"
                aria-label={`${verb}: ${t(`roles.${role}`)}`}
                disabled={change.isPending}
                onClick={() => {
                  change.mutate({ role, isHeld });
                }}
              >
                {verb}
              </Button>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
