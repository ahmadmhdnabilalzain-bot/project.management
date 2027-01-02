import type { AuthorityChoices, AuthorityPenalty } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { dirhams, filsOf } from './amount';
import { CommandError } from './command-error';
import type { AuthorityMutation } from './commands';
import { FormDialog } from './form-dialog';
import { useAuthorityNames } from './names';
import { usePenaltyAmount } from './queries';

export function PenaltyItem({
  penalty,
  command,
  projectId,
  choices,
}: {
  readonly penalty: AuthorityPenalty;
  readonly command: AuthorityMutation;
  readonly projectId: string;
  readonly choices: AuthorityChoices | undefined;
}) {
  const { t } = useTranslation('authority');
  const format = useFormatters();
  const user = useSignedInUser();
  const { company } = useAuthorityNames(choices);
  const amount = usePenaltyAmount(user, projectId, penalty.id, penalty.may.readAmount);
  const [asking, setAsking] = useState<'amount' | 'status'>();
  const ask = (next: 'amount' | 'status') => {
    command.reset();
    setAsking(next);
  };
  const close = () => {
    setAsking(undefined);
  };

  return (
    <li className="border-b border-divider py-3 last:border-b-0">
      <p className="font-medium">
        {t(`penaltyKind.${penalty.kind}`)} · <bdi>{penalty.ref}</bdi> ·{' '}
        {t(`penaltyStatus.${penalty.status}`)}
      </p>
      <p className="break-words">
        <bdi>{penalty.cause}</bdi>
      </p>
      <p className="text-sm text-text-muted">
        {format.date(new Date(penalty.issuedOn))} · {t('penalties.issuedTo')}:{' '}
        <bdi>{company(penalty.issuedToOrgId)}</bdi>
      </p>
      {penalty.statusReason && (
        <p className="text-sm text-text-muted">
          <bdi>{penalty.statusReason}</bdi>
        </p>
      )}
      {amount.error && <CommandError error={amount.error} />}
      <p className="text-sm">
        {/* Who may not read the amount learns only that there is one. */}
        {amount.data ? (
          <bdi>{dirhams(amount.data.amountMinor, format.locale)}</bdi>
        ) : (
          t(penalty.amountRecorded ? 'penalties.amountRecorded' : 'penalties.noAmount')
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        {penalty.may.recordAmount && (
          <Button
            variant="secondary"
            onClick={() => {
              ask('amount');
            }}
          >
            {t('penalties.typeAmount')}
          </Button>
        )}
        {penalty.may.changeStatus && (
          <Button
            variant="secondary"
            onClick={() => {
              ask('status');
            }}
          >
            {t('penalties.change')}
          </Button>
        )}
      </div>
      {asking === 'amount' && (
        <FormDialog
          title={t('penalties.typeAmount')}
          fields={[
            {
              name: 'amount',
              label: t('penalties.amount'),
              hint: t('penalties.amountHint'),
              type: 'text',
              initial: amount.data ? String(amount.data.amountMinor / 100) : '',
            },
            {
              name: 'receiptNo',
              label: t('penalties.receipt'),
              type: 'text',
              isOptional: true,
              initial: amount.data?.receiptNo ?? '',
            },
            {
              name: 'paidOn',
              label: t('penalties.paidOn'),
              type: 'date',
              isOptional: true,
              initial: amount.data?.paidOn ?? '',
            },
          ]}
          check={(values) =>
            values['amount'] && filsOf(values['amount']) === undefined
              ? { amount: t('penalties.badAmount') }
              : undefined
          }
          isBusy={command.isPending}
          error={command.error}
          onClose={close}
          onSave={({ amount: typed = '', receiptNo, paidOn }) => {
            const amountMinor = filsOf(typed);
            if (amountMinor === undefined) return;
            command.mutate(
              {
                kind: 'amount',
                penaltyId: penalty.id,
                // The version of the amount on the screen, where one is shown.
                version: amount.data?.rowVersion ?? penalty.rowVersion,
                body: {
                  amountMinor,
                  currency: 'AED',
                  ...(receiptNo ? { receiptNo } : {}),
                  ...(paidOn ? { paidOn } : {}),
                },
              },
              { onSuccess: close },
            );
          }}
        />
      )}
      {asking === 'status' && (
        <FormDialog
          title={t('penalties.change')}
          fields={[
            {
              name: 'status',
              label: t('visits.status'),
              type: 'select',
              options: (['under_appeal', 'resolved', 'rescinded'] as const)
                .filter((value) => value !== penalty.status)
                .map((value) => ({ value, label: t(`penaltyStatus.${value}`) })),
            },
            { name: 'reason', label: t('penalties.statusReason'), type: 'area' },
          ]}
          isBusy={command.isPending}
          error={command.error}
          onClose={close}
          onSave={({ status, reason = '' }) => {
            command.mutate(
              {
                kind: 'penaltyStatus',
                penaltyId: penalty.id,
                version: penalty.rowVersion,
                body: { status: status as 'under_appeal', reason },
              },
              { onSuccess: close },
            );
          }}
        />
      )}
    </li>
  );
}
