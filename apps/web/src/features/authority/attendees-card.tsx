import {
  AUTHORITY_ATTENDEE_SIDES,
  type AuthorityAttendeeInput,
  type AuthorityChoices,
  type AuthorityVisitDetail,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import type { AuthorityMutation } from './commands';
import { FormDialog } from './form-dialog';
import { useAuthorityNames, offeredCompanies } from './names';

/** Who came, by side. No person of an authority is named. */
export function AttendeesCard({
  visit,
  command,
  choices,
}: {
  readonly visit: AuthorityVisitDetail;
  readonly command: AuthorityMutation;
  readonly choices: AuthorityChoices | undefined;
}) {
  const { t } = useTranslation('authority');
  const { company, name } = useAuthorityNames(choices);
  const [isAdding, setAdding] = useState(false);

  return (
    <Card title={t('attendees.title')}>
      {visit.attendees.length === 0 && <p className="text-text-muted">{t('attendees.none')}</p>}
      <ul>
        {visit.attendees.map((one) => (
          <li key={one.id} className="py-1 break-words">
            {t(`side.${one.side}`)}
            {one.orgId && (
              <>
                {' · '}
                <bdi>{company(one.orgId)}</bdi>
              </>
            )}
            {one.roleLabel && (
              <>
                {' · '}
                <bdi>{one.roleLabel}</bdi>
              </>
            )}
          </li>
        ))}
      </ul>
      {visit.may.addAttendee && (
        <Button
          className="mt-2"
          variant="secondary"
          onClick={() => {
            command.reset();
            setAdding(true);
          }}
        >
          {t('attendees.add')}
        </Button>
      )}
      {isAdding && (
        <FormDialog
          title={t('attendees.add')}
          fields={[
            {
              name: 'side',
              label: t('attendees.side'),
              type: 'select',
              options: AUTHORITY_ATTENDEE_SIDES.map((value) => ({
                value,
                label: t(`side.${value}`),
              })),
            },
            {
              name: 'orgId',
              label: t('company'),
              type: 'select',
              options: offeredCompanies(choices).map((one) => ({
                value: one.id,
                label: name(one),
              })),
              isOptional: true,
              isShown: (values) => values['side'] !== 'authority',
            },
            {
              name: 'roleLabel',
              label: t('attendees.role'),
              type: 'text',
              isOptional: true,
            },
          ]}
          check={(values) =>
            values['orgId'] || values['roleLabel']?.trim()
              ? undefined
              : { roleLabel: t('required') }
          }
          isBusy={command.isPending}
          error={command.error}
          onClose={() => {
            setAdding(false);
          }}
          onSave={({ side, orgId, roleLabel }) => {
            command.mutate(
              {
                kind: 'attend',
                inspectionId: visit.id,
                body: {
                  side: side as AuthorityAttendeeInput['side'],
                  ...(orgId ? { orgId } : {}),
                  ...(roleLabel ? { roleLabel } : {}),
                },
              },
              {
                onSuccess: () => {
                  setAdding(false);
                },
              },
            );
          }}
        />
      )}
    </Card>
  );
}
