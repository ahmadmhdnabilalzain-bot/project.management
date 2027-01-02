import { decideWorkflowStepRoute } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import { useCommand } from './commands';
import { ReasonDialog } from './reason-dialog';

export type Outcome = 'approved' | 'rejected' | 'revise_and_resubmit';

export interface Step {
  readonly stepId: string;
  readonly rowVersion: number;
}

/** The answers of a step that needs no signature. Saying no always needs the reason. */
export function Decision({
  projectId,
  title,
  step,
  outcomes,
}: {
  readonly projectId: string;
  readonly title: string;
  readonly step: Step;
  readonly outcomes: readonly Outcome[];
}) {
  const { t } = useTranslation('handover');
  const command = useCommand(projectId);
  const [chosen, setChosen] = useState<Outcome>();
  return (
    <Card title={title}>
      <div className="flex flex-wrap gap-2">
        {outcomes.map((outcome) => (
          <Button
            key={outcome}
            variant={outcome === 'approved' ? 'primary' : 'secondary'}
            onClick={() => {
              command.reset();
              setChosen(outcome);
            }}
          >
            {t(`decide.${outcome}`)}
          </Button>
        ))}
      </div>
      {chosen && (
        <ReasonDialog
          title={t(`decide.${chosen}`)}
          confirm={t(`decide.${chosen}`)}
          textLabel={t('comment')}
          textRequired={chosen !== 'approved'}
          isSending={command.isPending}
          error={command.error}
          onClose={() => {
            setChosen(undefined);
          }}
          onSend={({ text }) => {
            const body = { outcome: chosen, ...(text === '' ? {} : { comment: text }) };
            command.mutate(
              async (client, key) =>
                client.call(decideWorkflowStepRoute, {
                  params: { projectId, stepId: step.stepId },
                  body,
                  ifMatch: step.rowVersion,
                  idempotencyKey: key([step.stepId, step.rowVersion, body]),
                }),
              {
                onSuccess: () => {
                  setChosen(undefined);
                },
              },
            );
          }}
        />
      )}
    </Card>
  );
}
