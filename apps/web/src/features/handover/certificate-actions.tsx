import {
  requestTocRoute,
  updateTocRoute,
  withdrawTocRoute,
  type TocAction,
  type TocDetail,
} from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import { SignedDecision } from './certificate-signing';
import { useCommand, type Send } from './commands';
import { Decision } from './decision';
import { HANDOVER_PATH } from './paths';
import { ReasonDialog, type Asked } from './reason-dialog';

const send = (action: TocAction, projectId: string, toc: TocDetail, { text, day }: Asked): Send => {
  const params = { projectId, tocId: toc.id };
  return async (client, key) => {
    const idempotencyKey = key([action, toc.id, toc.rowVersion, text, day]);
    switch (action) {
      case 'edit':
        return client.call(updateTocRoute, {
          params,
          body: { conditions: text === '' ? null : text },
          ifMatch: toc.rowVersion,
          idempotencyKey,
        });
      case 'record_completion':
        return client.call(updateTocRoute, {
          params,
          body: { completionDate: day },
          ifMatch: toc.rowVersion,
          idempotencyKey,
        });
      case 'request':
        return client.call(requestTocRoute, { params, idempotencyKey });
      case 'withdraw':
        return client.call(withdrawTocRoute, { params, idempotencyKey });
    }
  };
};

export function CertificateActions({
  projectId,
  toc,
}: {
  readonly projectId: string;
  readonly toc: TocDetail;
}) {
  const { t } = useTranslation('handover');
  const command = useCommand(projectId);
  const [open, setOpen] = useState<TocAction>();
  const close = () => {
    setOpen(undefined);
  };
  const { step } = toc;
  return (
    <>
      {toc.actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {toc.actions.map((action) => (
            <Button
              key={action}
              variant={action === 'request' ? 'primary' : 'secondary'}
              onClick={() => {
                command.reset();
                setOpen(action);
              }}
            >
              {t(`certificateAction.${action}`)}
            </Button>
          ))}
        </div>
      )}
      {open && (
        <ReasonDialog
          title={t(`certificateAction.${open}`)}
          description={t(`certificateHint.${open}`)}
          confirm={t(`certificateAction.${open}`)}
          withText={open === 'edit'}
          textRequired={false}
          textLabel={t('conditions')}
          {...(open === 'record_completion' ? { dayLabel: t('field.completionDate') } : {})}
          initial={{ text: toc.conditions ?? '', day: toc.completionDate ?? '' }}
          isSending={command.isPending}
          error={command.error}
          onClose={close}
          {...(open === 'request' && command.error !== null
            ? {
                help: (
                  <Link to={HANDOVER_PATH} params={{ projectId }} className="underline">
                    {t('seeWhatBlocks')}
                  </Link>
                ),
              }
            : {})}
          onSend={(asked) => {
            command.mutate(send(open, projectId, toc, asked), { onSuccess: close });
          }}
        />
      )}
      {step !== null &&
        (step.stepKey === 'inspect' ? (
          <Decision
            projectId={projectId}
            title={t('yourStep.inspect')}
            step={step}
            outcomes={['approved', 'revise_and_resubmit']}
          />
        ) : (
          <Card title={t(step.stepKey === 'recommend' ? 'yourStep.recommend' : 'yourStep.certify')}>
            <SignedDecision projectId={projectId} toc={toc} step={step} />
          </Card>
        ))}
    </>
  );
}
