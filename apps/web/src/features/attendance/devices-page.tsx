import type { AttendanceDeviceResponse, LocationChoice } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  ErrorState,
  PageHeader,
  Skeleton,
  type BadgeTone,
} from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useDevices, useGateLocations, type DeviceStep } from './device-queries';
import { DeviceStepDialog } from './device-step-dialog';
import { EnrolDialog } from './enrol-dialog';
import { TODAY_PATH } from './paths';
import { ATTENDANCE_PERMISSIONS } from './permissions';

const TONES: Readonly<Record<AttendanceDeviceResponse['status'], BadgeTone>> = {
  pending: 'warning',
  active: 'success',
  suspended: 'warning',
  revoked: 'neutral',
};
/** Suspended for one of these, a device is never resumed (design 06 section 3.2). */
const NEVER_RESUMED: readonly (string | null)[] = ['lost', 'stolen', 'compromised'];

function stepsFor(
  device: AttendanceDeviceResponse,
  may: { readonly manage: boolean; readonly approve: boolean },
): DeviceStep[] {
  const steps: DeviceStep[] = [];
  if (may.approve && device.status === 'pending') steps.push('approve');
  if (may.manage && device.status === 'active') steps.push('suspend');
  if (
    may.approve &&
    device.status === 'suspended' &&
    !NEVER_RESUMED.includes(device.suspendReason)
  ) {
    steps.push('resume');
  }
  if (may.manage && device.status !== 'revoked') steps.push('revoke');
  return steps;
}

/** The gate devices the reader's company runs. */
export function DevicesPage() {
  const { t, i18n } = useTranslation('attendance');
  useDocumentTitle(t('devices.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const can = useCan();
  const may = {
    manage: can(ATTENDANCE_PERMISSIONS.manageDevices),
    approve: can(ATTENDANCE_PERMISSIONS.approveDevices),
  };
  const devices = useDevices(user, projectId);
  const locations = useGateLocations(user, projectId, may.manage);
  const [isEnrolling, setEnrolling] = useState(false);
  const [open, setOpen] = useState<{ device: AttendanceDeviceResponse; step: DeviceStep }>();
  const items = devices.data?.pages.flatMap((page) => page.items);
  const locationName = (location: LocationChoice) =>
    `${(i18n.resolvedLanguage === 'ar' ? location.nameAr : null) ?? location.nameEn} (${location.code})`;
  const where = (locationId: string) => {
    const found = locations.data?.data.find((one) => one.id === locationId);
    return found ? locationName(found) : null;
  };

  return (
    <>
      <PageHeader
        title={t('devices.title')}
        breadcrumbs={[
          { label: t('title'), to: TODAY_PATH.replace('$projectId', projectId) },
          { label: t('devices.title') },
        ]}
        actions={
          may.manage && (
            <Button
              disabled={!locations.data}
              onClick={() => {
                setEnrolling(true);
              }}
            >
              {t('devices.enrol')}
            </Button>
          )
        }
      />
      {[devices, locations].map(
        (query, index) =>
          query.error && (
            <ErrorState
              key={index}
              title={t('errorTitle')}
              error={query.error}
              onRetry={() => void query.refetch()}
              className="mb-4"
            />
          ),
      )}
      {devices.isPending && <Skeleton />}
      {items?.length === 0 && <p className="text-text-muted">{t('devices.none')}</p>}
      {items && items.length > 0 && (
        <ul
          aria-label={t('devices.title')}
          className="divide-y divide-divider border-y border-divider"
        >
          {items.map((device) => (
            <li key={device.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex flex-col">
                <bdi className="self-start font-medium">{device.name}</bdi>
                <span className="flex flex-wrap items-center gap-x-3 text-sm text-text-muted">
                  <Badge tone={TONES[device.status]}>{t(`devices.status.${device.status}`)}</Badge>
                  <bdi>{t(`devices.kinds.${device.kind}`)}</bdi>
                  {where(device.locationId) && <bdi>{where(device.locationId)}</bdi>}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {stepsFor(device, may).map((step) => (
                  <Button
                    key={step}
                    variant={step === 'approve' ? 'primary' : 'secondary'}
                    aria-label={t(`devices.step.${step}.of`, { name: device.name })}
                    onClick={() => {
                      setOpen({ device, step });
                    }}
                  >
                    {t(`devices.step.${step}.send`)}
                  </Button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      {devices.hasNextPage && (
        <Button
          variant="secondary"
          className="mt-3"
          isLoading={devices.isFetchingNextPage}
          onClick={() => void devices.fetchNextPage()}
        >
          {t('loadMore')}
        </Button>
      )}
      {isEnrolling && (
        <EnrolDialog
          projectId={projectId}
          locations={locations.data?.data ?? []}
          isListCut={Boolean(locations.data?.page.nextCursor)}
          locationName={locationName}
          onClose={() => {
            setEnrolling(false);
          }}
        />
      )}
      {open && (
        <DeviceStepDialog
          projectId={projectId}
          device={open.device}
          step={open.step}
          onClose={() => {
            setOpen(undefined);
          }}
        />
      )}
    </>
  );
}
