import { useTranslation } from 'react-i18next';
import { companyName, useSignedInUser } from './session-context';
import { useSignOut } from './use-sign-out';

export interface Session {
  /** Name to show in the UI; never logged. */
  readonly displayName: string;
  /** The company shown now. */
  readonly companyName: string | undefined;
  /** Every company the person can act for, the current one included. */
  readonly companies: readonly { readonly organisationId: string; readonly name: string }[];
  readonly organisationId: string | null;
  readonly signOut: () => void;
  readonly hasSignOutFailed: boolean;
}

/** The signed-in user as the shell needs it. */
export function useSession(): Session {
  const user = useSignedInUser();
  const { t } = useTranslation('auth');
  const { signOut, hasFailed } = useSignOut();
  return {
    displayName: user.displayName ?? t('unknownUser'),
    companyName: companyName(user),
    companies: user.organisations,
    organisationId: user.organisationId,
    signOut,
    hasSignOutFailed: hasFailed,
  };
}
