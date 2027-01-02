import { useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { AuthScreen } from '../auth/auth-screen';
import { loginUrl, useAuthPlatform } from '../auth/platform';
import { cameByHand, markSentToSignIn, wasJustSentToSignIn } from '../auth/redirect-guard';
import { sanitizeReturnTo } from '../auth/return-to';
import { useSessionQuery } from '../auth/session';
import { usePageHeading } from '../auth/use-page-heading';
import { Waiting } from '../auth/waiting';
import { PartyChoice } from './party-choice';
import { keepPortalChoice } from './portal-choice';

/**
 * Where a person without a session lands: the party first, then the user name and password at the
 * sign-in service (L-061). The pick changes nothing that is secured: it is only kept in this tab,
 * to say afterwards that the account belongs to another portal. The account decides the rights.
 *
 * A signed-in person is not asked and goes on. Where the installation signs in with one card per
 * person (L-080), the card is the choice, so this page only leads to the cards.
 */
export function SignInPage() {
  // The address changes before the next page is ready, and the frame around this one with it.
  const isLeaving = useRouterState({
    select: (state) => !/^\/sign-in\/*$/.test(state.location.pathname),
  });
  return isLeaving ? <Waiting message="redirecting" /> : <Arrival />;
}

function Arrival() {
  const search = useRouterState({ select: (state) => state.location.searchStr });
  const returnTo = sanitizeReturnTo(new URLSearchParams(search).get('return_to') ?? '/');
  const { apiBasePath, assign, storage, hasSignInCards = false } = useAuthPlatform();
  const { data, isPending } = useSessionQuery();

  if (isPending) return <Waiting message="signingIn" />;
  if (data?.signedIn) return <GoOn to={returnTo} />;

  const signIn = () => {
    // From here the browser is on its way: back without a session is a loop.
    markSentToSignIn(storage, Date.now());
    assign(loginUrl(apiBasePath, returnTo));
  };
  if (hasSignInCards) return <ToTheCards onSignIn={signIn} />;
  return (
    <PartyChoice
      onPick={(portal) => {
        keepPortalChoice(storage, portal);
        signIn();
      }}
    />
  );
}

function GoOn({ to }: { readonly to: string }) {
  const router = useRouter();
  useEffect(() => {
    // Replaced, so that Back does not return to a page that only sends the person on.
    router.history.replace(to);
    // One redirect per visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <Waiting message="redirecting" />;
}

/** Goes to the cards at once. Back from them without a session gets a button, not a bounce. */
function ToTheCards({ onSignIn }: { readonly onSignIn: () => void }) {
  const { t } = useTranslation('auth');
  const { storage } = useAuthPlatform();
  const [wasSent] = useState(
    () => wasJustSentToSignIn(storage, Date.now()) && !cameByHand(window.performance),
  );

  useEffect(() => {
    if (!wasSent) onSignIn();
    // One redirect per visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!wasSent) return <Waiting message="redirecting" />;
  return <CardsButton title={t('signedOut.action')} onSignIn={onSignIn} />;
}

function CardsButton({
  title,
  onSignIn,
}: {
  readonly title: string;
  readonly onSignIn: () => void;
}) {
  const heading = usePageHeading(title);
  return (
    <AuthScreen>
      <h1 ref={heading} tabIndex={-1} className="text-2xl focus:outline-none">
        {title}
      </h1>
      <Button className="self-start" onClick={onSignIn}>
        {title}
      </Button>
    </AuthScreen>
  );
}
