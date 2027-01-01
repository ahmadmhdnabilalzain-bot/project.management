import type { IssuedInvitationAnswer, OpenInvitation } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { LinkShown } from './link-shown';
import { useIssueInvitation } from './queries';

/**
 * What the person may invite here: `member`, `administrator`, or a member who may be made one
 * (`either`).
 */
export type InviteAs = 'member' | 'administrator' | 'either';

/** Which invitation the dialog is for: a new one, or a new link for an open one. */
export type InvitationAsk = { readonly as: InviteAs } | { readonly renew: OpenInvitation };

export function InvitationDialog({
  companyId,
  ask,
  onClose,
}: {
  readonly companyId: string;
  readonly ask: InvitationAsk;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('setup');
  const form = useId();
  const issue = useIssueInvitation(useSignedInUser(), companyId);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [isAdministrator, setAdministrator] = useState(false);
  const [isAsked, setAsked] = useState(false);
  const [issued, setIssued] = useState<IssuedInvitationAnswer>();
  const renewed = 'renew' in ask ? ask.renew : undefined;
  const invitesAs = 'as' in ask ? ask.as : undefined;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setAsked(true);
    if (issue.isPending || email.trim() === '') return;
    if (renewed === undefined && name.trim() === '') return;
    const asAdministrator =
      invitesAs === 'administrator' || (invitesAs === 'either' && isAdministrator);
    issue.mutate(
      renewed === undefined
        ? {
            invite: {
              displayName: name.trim(),
              email: email.trim(),
              ...(asAdministrator ? { companyRole: 'organisation_admin' as const } : {}),
            },
          }
        : { renew: renewed.invitationId, email: email.trim() },
      { onSuccess: setIssued },
    );
  };

  const title = issued
    ? t('link.title')
    : renewed
      ? t('renew.title', { name: renewed.displayName })
      : t(invitesAs === 'administrator' ? 'invite.adminTitle' : 'invite.title');

  return (
    <Dialog
      isOpen
      title={title}
      onClose={onClose}
      // A click outside must not throw away a link that is shown this once.
      isDismissible={issued === undefined && !issue.isPending}
      footer={
        issued ? (
          <Button onClick={onClose}>{t('actions.done')}</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={issue.isPending}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" form={form} isLoading={issue.isPending}>
              {t('actions.send')}
            </Button>
          </>
        )
      }
    >
      {issued ? (
        <LinkShown issued={issued} />
      ) : (
        <form id={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
          {issue.error !== null && (
            <ErrorState title={t('failed')} error={issue.error} headingLevel={3} />
          )}
          {renewed && <p>{t('renew.body')}</p>}
          {invitesAs === 'administrator' && <p>{t('invite.otherCompany')}</p>}
          {!renewed && (
            <TextField
              label={t('invite.name')}
              value={name}
              required
              error={isAsked && name.trim() === '' ? t('invite.missing') : undefined}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          )}
          <TextField
            label={t('invite.email')}
            type="email"
            dir="ltr"
            value={email}
            required
            error={isAsked && email.trim() === '' ? t('invite.missing') : undefined}
            onChange={(event) => {
              setEmail(event.target.value);
            }}
          />
          {invitesAs === 'either' && (
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={isAdministrator}
                onChange={(event) => {
                  setAdministrator(event.target.checked);
                }}
              />
              {t('invite.asAdmin')}
            </label>
          )}
        </form>
      )}
    </Dialog>
  );
}
