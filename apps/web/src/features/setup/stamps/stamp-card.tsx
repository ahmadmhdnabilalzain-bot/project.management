import type { Stamp } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState } from '../../../components/ui';
import { useCompanyCan } from '../../../shell/company-permissions';
import { useAuthPlatform } from '../../auth/platform';
import { useSignedInUser } from '../../auth/session-context';
import { ConfirmDialog } from '../confirm-dialog';
import { useStampChange } from './queries';
import { RevokeDialog } from './revoke-dialog';
import { SignatoryDialog } from './signatory-dialog';
import { StampDialog } from './stamp-dialog';

type Open =
  | { readonly kind: 'signatory' | 'version' | 'revoke' | 'revokeVersion' }
  | { readonly kind: 'remove'; readonly userId: string; readonly name: string }
  | null;

const TONE = { draft: 'neutral', active: 'success', revoked: 'danger' } as const;

/** One stamp: what it looks like, who may apply it and what may be done with it now. */
export function StampCard({ stamp }: { readonly stamp: Stamp }) {
  const { t, i18n } = useTranslation(['stamps', 'setup']);
  const can = useCompanyCan();
  const user = useSignedInUser();
  const { apiBasePath } = useAuthPlatform();
  const change = useStampChange(user, stamp);
  const [open, setOpen] = useState<Open>(null);
  const version = stamp.versions[0];
  const isOpenStamp = stamp.status !== 'revoked' && stamp.revocationRequested === null;
  const mayManage = can('stamp:manage') && isOpenStamp;
  const mayRevoke = can('stamp:revoke') && stamp.status !== 'revoked';
  const askedByMe = stamp.revocationRequested?.byUserId === user.userId;
  const close = () => {
    setOpen(null);
    change.reset();
  };
  const day = (value: string) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'Asia/Dubai' }).format(
      new Date(value),
    );

  return (
    <Card>
      <div className="flex flex-col gap-4">
        <header className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">
            <bdi>{stamp.name}</bdi>
          </h2>
          <Badge tone={TONE[stamp.status]}>{t(`status.${stamp.status}`)}</Badge>
          <span className="text-sm text-text-muted">{t(`purpose.${stamp.purpose}`)}</span>
        </header>

        {stamp.revocationRequested && (
          <p className="text-sm text-critical">
            {t('card.revocationRequested', { name: stamp.revocationRequested.byName })}
          </p>
        )}
        {change.error !== null && open === null && (
          <ErrorState title={t('setup:failed')} error={change.error} headingLevel={3} />
        )}

        {version && (
          <div className="flex flex-wrap items-start gap-4">
            <img
              src={`${apiBasePath}/v1/org-stamps/${stamp.id}/versions/${String(version.versionNo)}/image`}
              alt={t('card.imageAlt', { name: stamp.name })}
              className="h-28 w-28 rounded border border-divider bg-paper object-contain p-1"
            />
            <div className="flex min-w-0 flex-col gap-1 text-sm">
              <p dir="ltr" className="break-words text-start">
                {version.textEn}
              </p>
              <p dir="rtl" lang="ar" className="break-words text-start">
                {version.textAr}
              </p>
              <p className="text-text-muted">
                {t('card.version', { number: version.versionNo, date: day(version.createdAt) })}
                {version.status === 'revoked' && ` · ${t('status.revoked')}`}
              </p>
            </div>
          </div>
        )}

        <section aria-label={t('card.signatories')} className="flex flex-col gap-1">
          <h3 className="text-sm font-medium">{t('card.signatories')}</h3>
          {stamp.signatories.length === 0 ? (
            <p className="text-sm text-text-muted">{t('card.noSignatory')}</p>
          ) : (
            <ul className="divide-y divide-divider">
              {stamp.signatories.map((person) => (
                <li key={person.userId} className="flex flex-wrap items-center gap-2 py-1 text-sm">
                  <span className="min-w-0 flex-1">
                    <bdi>{person.name}</bdi> · <bdi>{person.roleLabel}</bdi>
                    <span className="block text-text-muted">
                      {t('card.authorised', {
                        name: person.authorisedByName,
                        date: day(person.validFrom),
                      })}
                    </span>
                  </span>
                  {mayManage && (
                    <Button
                      variant="secondary"
                      aria-label={t('card.removeNamed', { name: person.name })}
                      onClick={() => {
                        setOpen({ kind: 'remove', userId: person.userId, name: person.name });
                      }}
                    >
                      {t('card.remove')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="flex flex-wrap gap-2">
          {mayManage && stamp.status === 'draft' && (
            <Button
              isLoading={change.isPending && open === null}
              disabled={stamp.signatories.length === 0}
              onClick={() => {
                change.mutate({ kind: 'activate' });
              }}
            >
              {t('card.activate')}
            </Button>
          )}
          {mayManage && (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen({ kind: 'signatory' });
                }}
              >
                {t('card.authorise')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen({ kind: 'version' });
                }}
              >
                {t('card.newVersion')}
              </Button>
            </>
          )}
          {mayRevoke && version?.status === 'current' && (
            <Button
              variant="secondary"
              onClick={() => {
                setOpen({ kind: 'revokeVersion' });
              }}
            >
              {t('card.revokeVersion')}
            </Button>
          )}
          {mayRevoke && !askedByMe && (
            <Button
              variant="danger"
              onClick={() => {
                setOpen({ kind: 'revoke' });
              }}
            >
              {t(stamp.revocationRequested ? 'card.confirmRevoke' : 'card.revoke')}
            </Button>
          )}
        </div>
        {mayManage && stamp.status === 'draft' && stamp.signatories.length === 0 && (
          <p className="text-sm text-text-muted">{t('card.activateNeeds')}</p>
        )}
      </div>

      {open?.kind === 'signatory' && <SignatoryDialog stamp={stamp} onClose={close} />}
      {open?.kind === 'revoke' && <RevokeDialog stamp={stamp} onClose={close} />}
      {open?.kind === 'revokeVersion' && version && (
        <RevokeDialog stamp={stamp} versionNo={version.versionNo} onClose={close} />
      )}
      {open?.kind === 'version' && (
        <StampDialog
          title={t('form.versionTitle')}
          error={change.error}
          isPending={change.isPending}
          onSave={({ textEn, textAr, imageBase64 }) => {
            change.mutate(
              { kind: 'addVersion', body: { textEn, textAr, imageBase64 } },
              { onSuccess: close },
            );
          }}
          onClose={close}
        />
      )}
      {open?.kind === 'remove' && (
        <ConfirmDialog
          title={t('remove.title')}
          body={t('remove.body', { name: open.name })}
          verb={t('card.remove')}
          error={change.error}
          isPending={change.isPending}
          onConfirm={() => {
            change.mutate({ kind: 'remove', userId: open.userId }, { onSuccess: close });
          }}
          onClose={close}
        />
      )}
    </Card>
  );
}
