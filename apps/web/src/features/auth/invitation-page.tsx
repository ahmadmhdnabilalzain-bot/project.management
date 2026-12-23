import { previewInvitationRoute, startInvitationRoute } from '@pm/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../../api/api-client-context';
import { ApiError } from '../../api/errors';
import { Button } from '../../components/ui';
import { describeError, logger } from '../../observability/logger';
import { useDocumentTitle } from '../../shell/use-document-title';
import { AuthScreen } from './auth-screen';
import { useAuthPlatform } from './platform';

const HTTP_UNPROCESSABLE = 422;
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** Tells two tokens apart without being one: 32 bits (FNV-1a) of a 256-bit secret. */
function fingerprint(token: string): string {
  let hash = FNV_OFFSET;
  for (let index = 0; index < token.length; index += 1) {
    hash = Math.imul(hash ^ token.charCodeAt(index), FNV_PRIME);
  }
  return (hash >>> 0).toString(16);
}

/** The server says one thing for every invitation that cannot be used: 422. */
const isDead = (error: unknown): boolean =>
  error instanceof ApiError && error.status === HTTP_UNPROCESSABLE;

/**
 * The token in the fragment, held in memory and taken out of the address bar and the history as
 * soon as it is read. A later link in the same tab replaces it.
 */
function useTokenFromFragment(): string {
  const router = useRouter();
  const hash = useRouterState({ select: (state) => state.location.hash });
  const [token, setToken] = useState(hash);
  if (hash !== '' && hash !== token) setToken(hash);
  useEffect(() => {
    // The browser history writes this with `history.replaceState`.
    if (hash !== '') router.history.replace('/invitation');
  }, [hash, router]);
  return token;
}

/**
 * Where an invitation link lands: `/invitation#<token>`. The token rides in the fragment, which
 * the browser never sends to a server, and leaves this page only in the body of the two calls.
 */
export function InvitationPage() {
  const { t } = useTranslation('auth');
  const client = useApiClient();
  const { assign } = useAuthPlatform();
  const token = useTokenFromFragment();
  useDocumentTitle(t('invitation.title'));
  // A refusal of the start belongs to the token it was asked with.
  const [startedFor, setStartedFor] = useState('');

  const preview = useQuery({
    // Keys are visible to developer tools, so only a fingerprint of the token is part of one.
    queryKey: ['invitation-preview', fingerprint(token)],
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

  const startError = startedFor === token ? start.error : null;
  const dead = token === '' || isDead(preview.error) || isDead(startError);
  const failed = !dead && (preview.isError || startError !== null);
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
            disabled={startedFor === token && (start.isPending || start.isSuccess)}
            onClick={() => {
              setStartedFor(token);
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
