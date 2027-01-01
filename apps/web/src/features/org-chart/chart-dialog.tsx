import type { OrgChart, OrgChartCompany } from '@pm/contracts';
import { useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextField } from '../../components/ui';
import type { ChartChange } from './org-chart-queries';

/** What the open dialog is for. */
export type Asked =
  | { readonly kind: 'addSeat'; readonly company: OrgChartCompany }
  | {
      readonly kind: 'seatPerson';
      readonly company: OrgChartCompany;
      readonly positionId: string;
      readonly contactAllowed: boolean;
    }
  | {
      readonly kind: 'endHolding';
      readonly positionId: string;
      readonly holderId: string;
      readonly rowVersion: number;
      readonly name: string;
    }
  | { readonly kind: 'removeSeat'; readonly positionId: string; readonly rowVersion: number };

const NAMED = 'contact';
const FORM = 'org-chart-form';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date());

interface Props {
  readonly asked: Asked;
  readonly roles: OrgChart['roles'];
  readonly isArabic: boolean;
  readonly isSaving: boolean;
  readonly onClose: () => void;
  readonly onSave: (change: ChartChange) => void;
}

/** The one dialog of the chart: add a seat, fill it, end a holding or remove an empty seat. */
export function ChartDialog({ asked, roles, isArabic, isSaving, onClose, onSave }: Props) {
  const { t } = useTranslation('org-chart');
  const [roleId, setRoleId] = useState('');
  const [label, setLabel] = useState('');
  const [who, setWho] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');

  const change = (): ChartChange => {
    switch (asked.kind) {
      case 'addSeat':
        return {
          kind: 'addSeat',
          participantId: asked.company.participantId,
          staffRoleId: roleId,
          ...(label.trim() ? { slotLabel: label.trim() } : {}),
        };
      case 'seatPerson':
        return who === NAMED
          ? {
              kind: 'holdByContact',
              positionId: asked.positionId,
              contactName: name.trim(),
              ...(phone.trim() ? { contactWorkPhone: phone.trim() } : {}),
              ...(email.trim() ? { contactWorkEmail: email.trim() } : {}),
            }
          : { kind: 'holdByUser', positionId: asked.positionId, userId: who };
      case 'endHolding': {
        const { positionId, holderId, rowVersion } = asked;
        return { kind: 'endHolding', positionId, holderId, rowVersion, validTo: today() };
      }
      case 'removeSeat':
        return { kind: 'removeSeat', positionId: asked.positionId, rowVersion: asked.rowVersion };
    }
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    onSave(change());
  };

  const title =
    asked.kind === 'addSeat'
      ? t('addSeat')
      : asked.kind === 'seatPerson'
        ? t('seatPerson')
        : asked.kind === 'endHolding'
          ? t('confirmEnd', { name: asked.name })
          : t('confirmRemove');

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={FORM} disabled={isSaving}>
            {t('save')}
          </Button>
        </>
      }
    >
      <form id={FORM} className="flex flex-col gap-4" onSubmit={submit}>
        {asked.kind === 'addSeat' && (
          <>
            <Select
              label={t('role')}
              required
              value={roleId}
              onChange={(event) => {
                setRoleId(event.target.value);
              }}
              placeholder={t('chooseRole')}
              options={roles
                .filter((role) => asked.company.roleIds.includes(role.id))
                .map((role) => ({ value: role.id, label: isArabic ? role.nameAr : role.nameEn }))}
            />
            <TextField
              label={t('slotLabel')}
              value={label}
              maxLength={40}
              onChange={(event) => {
                setLabel(event.target.value);
              }}
            />
          </>
        )}
        {asked.kind === 'seatPerson' && (
          <>
            <Select
              label={t('who')}
              required
              value={who}
              onChange={(event) => {
                setWho(event.target.value);
              }}
              placeholder={t('choosePerson')}
              options={[
                ...asked.company.members.map((one) => ({ value: one.userId, label: one.name })),
                ...(asked.contactAllowed ? [{ value: NAMED, label: t('namedContact') }] : []),
              ]}
            />
            {who === NAMED && (
              <>
                <TextField
                  label={t('contactName')}
                  required
                  value={name}
                  maxLength={120}
                  onChange={(event) => {
                    setName(event.target.value);
                  }}
                />
                <TextField
                  label={t('workPhone')}
                  type="tel"
                  dir="ltr"
                  value={phone}
                  pattern="\+?[0-9 \(\)\-]{5,30}"
                  onChange={(event) => {
                    setPhone(event.target.value);
                  }}
                />
                <TextField
                  label={t('workEmail')}
                  type="email"
                  dir="ltr"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                  }}
                />
              </>
            )}
          </>
        )}
      </form>
    </Dialog>
  );
}
