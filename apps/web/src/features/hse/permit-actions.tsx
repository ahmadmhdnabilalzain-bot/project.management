import type { PermitDetail } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import type { PermitCommand } from './permit-commands';

/** What needs words or a confirmation before it is done; `edit` is its own part of the page. */
export type Asking =
  'submit' | 'acknowledge' | 'suspend' | 'close' | 'requestRenewal' | 'renew' | 'return';

/** The buttons of what the server offers this person now. */
export function PermitActions({
  permit,
  isBusy,
  onRun,
  onAsk,
}: {
  readonly permit: PermitDetail;
  readonly isBusy: boolean;
  readonly onRun: (command: PermitCommand) => void;
  readonly onAsk: (asking: Asking) => void;
}) {
  const { t } = useTranslation('hse');
  const can = (action: PermitDetail['actions'][number]) => permit.actions.includes(action);
  const step = permit.openStep;
  return (
    <>
      {step && (
        <>
          <Button
            disabled={isBusy}
            onClick={() => {
              onRun({ kind: 'decide', body: { outcome: 'approved' } });
            }}
          >
            {t(step.stepKey === 'issue' ? 'permit.do.issue' : 'permit.do.authorise')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              onAsk('return');
            }}
          >
            {t('permit.do.return')}
          </Button>
        </>
      )}
      {(['accept', 'lift'] as const).filter(can).map((action) => (
        <Button
          key={action}
          disabled={isBusy}
          onClick={() => {
            onRun({ kind: action });
          }}
        >
          {t(`permit.do.${action}`)}
        </Button>
      ))}
      {(['submit', 'requestRenewal', 'renew'] as const).filter(can).map((action) => (
        <Button
          key={action}
          onClick={() => {
            onAsk(action);
          }}
        >
          {t(`permit.do.${action}`)}
        </Button>
      ))}
      {(['acknowledge', 'close'] as const).filter(can).map((action) => (
        <Button
          key={action}
          variant="secondary"
          onClick={() => {
            onAsk(action);
          }}
        >
          {t(`permit.do.${action}`)}
        </Button>
      ))}
      {can('suspend') && (
        <Button
          variant="danger"
          onClick={() => {
            onAsk('suspend');
          }}
        >
          {t('permit.do.suspend')}
        </Button>
      )}
    </>
  );
}
