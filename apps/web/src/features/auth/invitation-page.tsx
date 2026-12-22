import { previewInvitationRoute, startInvitationRoute } from '@pm/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../../api/api-client-context';
import { ApiError } from '../../api/errors';
import { Button } from '../../components/ui';
import { describeError, logger } from '../../observability/logger';
import { useDocumentTitle } from '../../shell/use-document-title';
import { AuthScreen } from './auth-screen';
import { useAuthPlatform } from './platform';

const HTTP_UNPROCESSABLE = 422;

/** The server says one thing for every invitation that cannot be used: 422. */
const isDead = (error: unknown): boolean =>
  error instanceof ApiError && error.status === HTTP_UNPROCESSABLE;

/**
 * Where an invitation link lands: `/invitation#<token>`. The token rides in the fragment, which
 * the browser never sends to a server, and leaves this page only in the body of the two calls.
 */
export function InvitationPage() {
  const { t } = useTranslation('auth');
  const client = useApiClient();
  const { assign } = useAuthPlatform();
  const token = useRouterState({ select: (state) => state.location.hash });
  useDocumentTitle(t('invitation.title'));

  const preview = useQuery({
    // The token is not part of the key: keys are visible to developer tools.
    queryKey: ['invitation-preview'],
    queryFn: async () => (await client.call(previewInvitationRoute, { body: { token } })).data,
    enabled: token !== '',
    retry: false,
    gcTime: 0,
  });
  const start = useMutation({
    mutationFn: async () => (await client.call(startInvitationRoute, { body: { token } })).data,
    onSuccess: (data) => {
      if ('authorizationUrl' in data) assign(data.authorizationUrl);
    },
    onError: (error) => {
      logger.error('Could not start the invitation sign-in.', describeError(error));
    },
  });

  const dead = token === '' || isDead(preview.error) || isDead(start.error);
  const failed = !dead && (preview.isError || start.isError);
  const invite = preview.data && 'organisationName' in preview.data ? preview.data : undefined;

  return (
    <AuthScreen>
      <h1 className="text-2xl">{t('invitation.title')}</h1>
      {dead && <p role="alert">{t('invitation.dead')}</p>}
      {failed && (
        <>
          <p role="alert">{t('invitation.unreachable')}</p>
          <Button
            className="self-start"
            onClick={() => {
              start.reset();
              void preview.refetch();
            }}
          >
            {t('invitation.retry')}
          </Button>
        </>
      )}
      {!dead && !failed && !invite && <p role="status">{t('invitation.checking')}</p>}
      {!dead && !failed && invite && (
        <>
          <p>{t('invitation.from')}</p>
          <p className="rounded-card border border-divider-strong p-4">
            <span className="block text-lg">
              <bdi>{invite.organisationName}</bdi>
            </span>
            <span className="block text-sm text-text-muted">
              <bdi>{invite.tenantName}</bdi>
            </span>
          </p>
          <p className="text-sm text-text-muted">{t('invitation.sameAddress')}</p>
          <Button
            className="self-start"
            disabled={start.isPending || start.isSuccess}
            onClick={() => {
              start.mutate();
            }}
          >
            {t('invitation.accept')}
          </Button>
        </>
      )}
    </AuthScreen>
  );
}
