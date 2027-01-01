import type { IssuedInvitationAnswer } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, TextField } from '../../components/ui';

/** The link of a new invitation, the one time the server gives it. */
export function LinkShown({ issued }: { readonly issued: IssuedInvitationAnswer }) {
  const { t } = useTranslation('setup');
  const [isCopied, setCopied] = useState(false);
  const { link } = issued;
  if (link === undefined) return <p>{t('link.missing')}</p>;
  return (
    <div className="flex flex-col items-start gap-3">
      <p>{t('link.body')}</p>
      <TextField
        label={t('link.label')}
        value={link}
        readOnly
        dir="ltr"
        className="w-full"
        onFocus={(event) => {
          event.target.select();
        }}
      />
      <Button
        variant="secondary"
        data-autofocus
        onClick={() => {
          // Where the clipboard is refused the link stays selectable above.
          void navigator.clipboard.writeText(link).then(
            () => {
              setCopied(true);
            },
            () => undefined,
          );
        }}
      >
        {t(isCopied ? 'actions.copied' : 'actions.copy')}
      </Button>
    </div>
  );
}
