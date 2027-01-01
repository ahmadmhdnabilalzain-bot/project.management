import type { Contact } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Heading } from '../../../components/ui';

export type ContactStep =
  { readonly type: 'add' } | { readonly type: 'confirm' | 'retire'; readonly contact: Contact };

/** Who at the subcontractor can be written to, and who still waits for a second person. */
export function ContactList({
  contacts,
  canManage,
  onStep,
}: {
  readonly contacts: readonly Contact[];
  readonly canManage: boolean;
  readonly onStep: (step: ContactStep) => void;
}) {
  const { t } = useTranslation('document-control');
  const labelId = useId();
  const held = contacts.filter((contact) => contact.state !== 'retired');
  return (
    <section aria-labelledby={labelId} className="border-t border-divider pt-3">
      <Heading level={3} id={labelId} className="text-sm font-medium">
        {t('submittals.send.contacts')}
      </Heading>
      <ul className="divide-y divide-divider">
        {held.map((contact) => (
          <li key={contact.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0 text-sm">
              <bdi className="font-medium">{contact.name}</bdi>
              <span className="block break-all text-text-muted">
                {contact.addressUnreadable ? (
                  t('submittals.send.unreadable')
                ) : contact.email === null ? (
                  t('submittals.send.hidden')
                ) : (
                  <bdi dir="ltr">{contact.email}</bdi>
                )}
              </span>
              {contact.state === 'unconfirmed' && (
                <span className="block text-attention">
                  {t(contact.addedByMe ? 'submittals.send.waitsOther' : 'submittals.send.waitsYou')}
                </span>
              )}
            </span>
            {canManage && (
              <span className="flex gap-2">
                {contact.state === 'unconfirmed' && !contact.addedByMe && (
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={t('submittals.send.confirmOf', { name: contact.name })}
                    onClick={() => {
                      onStep({ type: 'confirm', contact });
                    }}
                  >
                    {t('submittals.send.confirmContact')}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t('submittals.send.retireOf', { name: contact.name })}
                  onClick={() => {
                    onStep({ type: 'retire', contact });
                  }}
                >
                  {t('submittals.send.retire')}
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {canManage && (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            onStep({ type: 'add' });
          }}
        >
          {t('submittals.send.add')}
        </Button>
      )}
    </section>
  );
}
