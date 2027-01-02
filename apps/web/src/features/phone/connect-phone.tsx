import { mobileInstallationRoute } from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../../api/api-client-context';
import { ApiError } from '../../api/errors';
import { Dialog } from '../../components/ui';
import { AddressCode } from './address-code';

/** How long "this installation offers phones" is believed before it is asked again. */
const OFFER_FRESH_MS = 5 * 60_000;

/** The account menu's way to the phone app; nothing where the installation has phones off. */
export function ConnectPhone() {
  const { t } = useTranslation('phone');
  const client = useApiClient();
  const [isOpen, setOpen] = useState(false);
  const offered = useQuery({
    queryKey: ['phones-offered'],
    staleTime: OFFER_FRESH_MS,
    retry: false,
    queryFn: async ({ signal }): Promise<boolean> => {
      try {
        await client.call(mobileInstallationRoute, { signal });
        return true;
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return false;
        throw error;
      }
    },
  });
  if (offered.data !== true) return null;
  // The phone sends its requests to the origin it is given, which is where this page came from.
  const address = window.location.origin;

  return (
    <>
      <button
        type="button"
        className="min-h-11 w-full rounded-control px-3 py-2 text-start hover:bg-surface-2 md:min-h-9"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('connect')}
      </button>
      <Dialog
        isOpen={isOpen}
        onClose={() => {
          setOpen(false);
        }}
        title={t('connect')}
        description={t('how')}
      >
        <div className="flex flex-col items-center gap-3">
          <AddressCode address={address} label={t('code', { address })} />
          <p className="text-center font-medium break-all">
            <bdi dir="ltr">{address}</bdi>
          </p>
        </div>
      </Dialog>
    </>
  );
}
