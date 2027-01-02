import {
  HANDOVER_ATTESTATION_KINDS,
  listHandoverAttestationsRoute,
  recordHandoverAttestationRoute,
  revokeHandoverAttestationRoute,
  type HandoverAttestationList,
} from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { ApiError } from '../../api/errors';
import { Button, Card, ErrorState } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useCommand } from './commands';
import { ReasonDialog } from './reason-dialog';
import { handoverKey } from './queries';
import { useCompanyName } from './text';

type Kind = (typeof HANDOVER_ATTESTATION_KINDS)[number];

/**
 * What the employer states in writing where no record proves it. Hidden when there is none, and
 * from who may not read it; a failure to load is said, never passed off as none.
 */
export function Attestations({ projectId }: { readonly projectId: string }) {
  const { t } = useTranslation('handover');
  const client = useApiClient();
  const scope = useSignedInUser();
  const companyName = useCompanyName();
  const command = useCommand(projectId);
  const [open, setOpen] = useState<{ kind: Kind; revoke?: string }>();
  const query = useQuery({
    queryKey: [...handoverKey(scope, projectId), 'attestations'],
    queryFn: async ({ signal }): Promise<HandoverAttestationList> => {
      const { data, status } = await client.call(listHandoverAttestationsRoute, {
        signal,
        params: { projectId },
      });
      if (!('mayAttest' in data)) {
        throw unexpectedAnswer(listHandoverAttestationsRoute.operationId, status);
      }
      return data;
    },
  });
  const status = query.error instanceof ApiError ? query.error.status : undefined;
  if (status === 403 || status === 404) return null;
  const failure = query.error !== null && (
    <ErrorState
      title={t('errorTitle')}
      error={query.error}
      onRetry={() => void query.refetch()}
      headingLevel={3}
    />
  );
  const list = unlessRefused(query.data, query.error);
  if (!list) return failure && <Card title={t('attestations')}>{failure}</Card>;
  const live = list.items.filter((one) => one.revokedAt === null);
  if (live.length === 0 && !list.mayAttest && !failure) return null;
  const close = () => {
    setOpen(undefined);
  };
  return (
    <Card title={t('attestations')}>
      {failure}
      <ul className="divide-y divide-divider">
        {HANDOVER_ATTESTATION_KINDS.map((kind) => {
          const given = live.find((one) => one.kind === kind);
          if (!given && !list.mayAttest) return null;
          return (
            <li key={kind} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span className="flex flex-col">
                <span className="font-medium">{t(`attestation.${kind}`)}</span>
                {given && (
                  <span className="text-sm text-text-muted">
                    <bdi>{companyName(given.attestedBy)}</bdi> · <bdi>{given.reason}</bdi>
                  </span>
                )}
              </span>
              {list.mayAttest && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    command.reset();
                    setOpen({ kind, ...(given ? { revoke: given.id } : {}) });
                  }}
                >
                  {t(given ? 'revoke' : 'attest')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {open && (
        <ReasonDialog
          title={t(`attestation.${open.kind}`)}
          confirm={t(open.revoke === undefined ? 'attest' : 'revoke')}
          withText={open.revoke === undefined}
          isSending={command.isPending}
          error={command.error}
          onClose={close}
          onSend={({ text }) => {
            const { kind, revoke } = open;
            command.mutate(
              async (api, key) =>
                revoke === undefined
                  ? api.call(recordHandoverAttestationRoute, {
                      params: { projectId },
                      body: { kind, reason: text },
                      idempotencyKey: key([kind, text]),
                    })
                  : api.call(revokeHandoverAttestationRoute, {
                      params: { projectId, attestationId: revoke },
                      idempotencyKey: key([revoke]),
                    }),
              { onSuccess: close },
            );
          }}
        />
      )}
    </Card>
  );
}
