import { useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState } from '../../components/ui';
import { useDeploymentProfile } from '../../config/deployment-profile';
import { removeAllDrafts } from '../submittals/signing/draft-storage';
import { describeError, logger } from '../../observability/logger';
import { useIsStatusPage } from '../../shell/use-is-status-page';
import { AuthScreen } from './auth-screen';
import { OrganisationChooser } from './organisation-chooser';
import { loginUrl, useAuthPlatform } from './platform';
import {
  cameByHand,
  clearSignInMark,
  markSentToSignIn,
  wasJustSentToSignIn,
} from './redirect-guard';
import { sanitizeReturnTo } from './return-to';
import { SessionUserContext } from './session-context';
import { StepUpPrompt } from './step-up-prompt';
import { useSessionQuery, type SessionState } from './session';
import { usePageHeading } from './use-page-heading';
import { useSignOut } from './use-sign-out';

/**
 * Renders its children only for a signed-in person acting for a company. Anyone else is sent to
 * the sign-in page and, once signed in, back to the page they asked for.
 */
export function SessionGate({
  children,
  statusPage,
}: {
  readonly children: ReactNode;
  readonly statusPage: ReactNode;
}) {
  const { data, error, refetch } = useSessionQuery();
  const isStatusPage = useIsStatusPage();

  useEffect(() => {
    if (error) logger.error('Could not read the session.', describeError(error));
  }, [error]);

  if (data?.signedIn) return <SignedIn state={data}>{children}</SignedIn>;
  if (data) return <SendToSignIn reason={data.reason} />;
  if (error) {
    // No session is known, so no frame that needs one.
    if (isStatusPage) return <AuthScreen>{statusPage}</AuthScreen>;
    return (
      <AuthScreen>
        <SessionUnavailable error={error} onRetry={() => void refetch()} />
      </AuthScreen>
    );
  }
  return <Waiting message="signingIn" />;
}

function SignedIn({
  state,
  children,
}: {
  readonly state: Extract<SessionState, { signedIn: true }>;
  readonly children: ReactNode;
}) {
  const { storage } = useAuthPlatform();
  const { user } = state;

  useEffect(() => {
    clearSignInMark(storage);
  }, [storage]);

  return (
    <SessionUserContext.Provider value={user}>
      {user.organisationId === null ? <CompanyRequired /> : children}
      <StepUpPrompt />
    </SessionUserContext.Provider>
  );
}

/** A person of several companies chooses one; a person of none can only sign out. */
function CompanyRequired() {
  const { t } = useTranslation('auth');
  const { signOut, isPending, hasFailed } = useSignOut();
  return (
    <AuthScreen>
      <OrganisationChooser />
      {hasFailed && <p role="alert">{t('signOutFailed')}</p>}
      <Button
        variant="ghost"
        className="-ms-4 self-start text-text-muted"
        isLoading={isPending}
        onClick={signOut}
      >
        {t('signOut')}
      </Button>
    </AuthScreen>
  );
}

function SendToSignIn({
  reason,
}: {
  readonly reason: Extract<SessionState, { signedIn: false }>['reason'];
}) {
  const { apiBasePath, assign, storage } = useAuthPlatform();
  const router = useRouter();
  // A demo's sign-in service shows one card per person: that pick is the party, so no page before it.
  const isDemo = useDeploymentProfile() === 'demo';
  const location = useRouterState({ select: (state) => state.location.href });
  // Decided once per visit, so a re-render cannot turn the first redirect into a "loop".
  const [isLooping] = useState(
    () => wasJustSentToSignIn(storage, Date.now()) && !cameByHand(window.performance),
  );
  const returnTo = sanitizeReturnTo(location);

  useEffect(() => {
    // A session ended on purpose takes what was typed and not sent with it, as signing out does.
    if (reason === 'revoked') removeAllDrafts(storage);
  }, [reason, storage]);

  useEffect(() => {
    if (reason === 'anonymous') {
      if (isLooping) {
        logger.error('Sign-in loop: still no session right after signing in.', {
          operation: 'signin',
        });
        return;
      }
      if (isDemo) {
        markSentToSignIn(storage, Date.now());
        assign(loginUrl(apiBasePath, returnTo));
        return;
      }
      // Replaced, so that Back from the sign-in page does not bounce straight back to it.
      router.history.replace(
        returnTo === '/' ? '/sign-in' : `/sign-in?return_to=${encodeURIComponent(returnTo)}`,
      );
      return;
    }
    assign(
      reason === 'revoked'
        ? '/signed-out?reason=revoked'
        : `/signed-out?reason=expired&return_to=${encodeURIComponent(returnTo)}`,
    );
    // One redirect per visit: the target must not change under a navigation already started.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLooping]);

  if (isLooping && reason === 'anonymous') return <SignInFailed returnTo={location} />;
  return <Waiting message="redirecting" />;
}

function SignInFailed({ returnTo }: { readonly returnTo: string }) {
  const { t } = useTranslation('auth');
  const { apiBasePath, assign } = useAuthPlatform();
  const heading = usePageHeading(t('error.title'));
  return (
    <AuthScreen>
      <h1 ref={heading} tabIndex={-1} className="text-2xl focus:outline-none">
        {t('error.title')}
      </h1>
      <p role="alert">{t('error.body')}</p>
      <Button
        className="self-start"
        onClick={() => {
          assign(loginUrl(apiBasePath, sanitizeReturnTo(returnTo)));
        }}
      >
        {t('error.retry')}
      </Button>
    </AuthScreen>
  );
}

function SessionUnavailable({
  error,
  onRetry,
}: {
  readonly error: unknown;
  readonly onRetry: () => void;
}) {
  const { t } = useTranslation('auth');
  return (
    <ErrorState
      title={t('error.title')}
      description={t('error.body')}
      error={error}
      onRetry={onRetry}
      headingLevel={1}
    />
  );
}

function Waiting({ message }: { readonly message: 'signingIn' | 'redirecting' }) {
  const { t } = useTranslation('auth');
  return (
    <AuthScreen>
      <p role="status" className="text-text-muted">
        {t(message)}
      </p>
    </AuthScreen>
  );
}
