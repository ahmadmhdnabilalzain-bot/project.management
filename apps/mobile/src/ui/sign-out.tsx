import { useLeave } from '../state/use-leave';
import { useWords } from '../state/language';
import { Button, Notice } from './kit';

/** The way out, wherever it is offered: it says first what would be lost. */
export function SignOut({ label = 'signOut' }: { readonly label?: 'signOut' | 'back' }) {
  const { warned, leave } = useLeave();
  const { t } = useWords();

  return (
    <>
      {warned ? <Notice tone="critical">{t('signOutUnsent')}</Notice> : null}
      <Button quiet label={t(warned ? 'signOutAnyway' : label)} onPress={leave} />
    </>
  );
}
