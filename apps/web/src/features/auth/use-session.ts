import { useTranslation } from 'react-i18next';
import { companyName, useSignedInUser } from './session-context';
import { useSignOut } from './use-sign-out';

export interface Session {
  /** Name to show in the UI; never logged. */
  readonly displayName: string;
  /** The person's own name; `null` when the account has none. */
  readonly fullName: string | null;
  /** The company shown now. */
  readonly companyName: string | undefined;
  /** Every company the person can act for, the current one included. */
  readonly companies: readonly { readonly organisationId: string; readonly name: string }[];
  readonly organisationId: string | null;
  readonly signOut: () => void;
  readonly hasSignOutFailed: boolean;
}

/** A blank name counts as none. */
function nonBlank(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/** The signed-in user as the shell needs it. */
export function useSession(): Session {
  const user = useSignedInUser();
  const { t } = useTranslation('auth');
  const { signOut, hasFailed } = useSignOut();
  const fullName = nonBlank(user.displayName);
  return {
    displayName: fullName ?? t('unknownUser'),
    fullName,
    companyName: companyName(user),
    companies: user.organisations,
    organisationId: user.organisationId,
    signOut,
    hasSignOutFailed: hasFailed,
  };
}
