/** Stored rows as the screens read them: status, certification and what the caller may do now. */
import type {
  PlantAsset,
  PlantAssetDetail,
  PlantBoardEntry,
  PlantCertificate,
  PlantLocation,
  PlantStatus,
} from '@pm/contracts';
import { certificateState, certificationOf, daysBetween } from './domain/certification.js';
import type { PlantAccess, PlantCaller } from './plant.access.js';
import type { PlantCompanies } from './plant.companies.js';
import type { StoredAsset, StoredCertificate, StoredMove } from './plant.repository.js';

export interface DescribeContext {
  readonly caller: PlantCaller;
  readonly access: Pick<PlantAccess, 'may'>;
  readonly companies: PlantCompanies;
  readonly locations: ReadonlyMap<string, PlantLocation>;
  /** The civil date in the UAE. */
  readonly today: string;
}

const statusOf = (asset: StoredAsset): PlantStatus => {
  if (asset.demobilisedOn !== null) return 'demobilised';
  return asset.locationNodeId === null ? 'registered' : 'in_service';
};

/** Whether the caller's company records this machine at all. */
export const keeps = (context: DescribeContext, asset: StoredAsset): boolean =>
  context.companies.mayActFor(context.caller.principal.orgId, asset.userOrgId);

export function describeAsset(
  asset: StoredAsset,
  certificates: readonly StoredCertificate[],
  context: DescribeContext,
): PlantAsset {
  const { companies, caller, access } = context;
  const live = asset.demobilisedOn === null && keeps(context, asset);
  const certification = certificationOf(asset, certificates, context.today);
  const ready = ['not_required', 'certified', 'expiring'].includes(certification.state);
  const actions: PlantAsset['actions'] = [];
  if (live) {
    if (access.may(caller, 'plant:edit')) actions.push('edit');
    if (access.may(caller, 'plant:assign') && ready) actions.push('move');
    if (access.may(caller, 'plant:assign')) actions.push('demobilise');
    if (access.may(caller, 'plant_certificate:create')) actions.push('add_certificate');
  }
  return {
    id: asset.id,
    ref: asset.ref,
    ownership: asset.ownership,
    category: asset.category,
    makeModel: asset.makeModel,
    serialNo: asset.serialNo,
    plateNo: asset.plateNo,
    yearOfManufacture: asset.yearOfManufacture,
    capacityValue: asset.capacityValue,
    capacityUnit: asset.capacityUnit,
    owner: companies.named(asset.ownerOrgId),
    supplier: asset.supplierOrgId === null ? null : companies.named(asset.supplierOrgId),
    user: companies.named(asset.userOrgId),
    location:
      asset.locationNodeId === null ? null : (context.locations.get(asset.locationNodeId) ?? null),
    onSiteFrom: asset.onSiteFrom,
    expectedReleaseOn: asset.expectedReleaseOn,
    demobilisedOn: asset.demobilisedOn,
    status: statusOf(asset),
    certification: certification.state,
    certificateValidTo: certification.validTo,
    rowVersion: asset.rowVersion,
    actions,
  };
}

export function describeCertificate(
  certificate: StoredCertificate,
  asset: StoredAsset,
  context: DescribeContext,
): PlantCertificate {
  const { caller, access, today } = context;
  const waiting = certificate.status === 'pending_verification' && asset.demobilisedOn === null;
  return {
    id: certificate.id,
    ref: certificate.ref,
    certificateType: certificate.certificateType,
    issuingBody: certificate.issuingBody,
    accreditationRef: certificate.accreditationRef,
    certificateNo: certificate.certificateNo,
    serialNoOnCertificate: certificate.serialNoOnCertificate,
    validFrom: certificate.validFrom,
    validTo: certificate.validTo,
    state: certificateState(certificate, today),
    rejectionReason: certificate.rejectionReason,
    rowVersion: certificate.rowVersion,
    mayDecide:
      waiting &&
      certificate.recordedBy !== caller.principal.userId &&
      access.may(caller, 'plant_certificate:verify'),
    mayAttach:
      waiting &&
      certificate.recordedOrgId === caller.principal.orgId &&
      access.may(caller, 'plant_certificate:create'),
  };
}

export function describeBoardEntry(
  { asset, certificate }: { asset: StoredAsset; certificate: StoredCertificate },
  context: DescribeContext,
): PlantBoardEntry {
  return {
    assetId: asset.id,
    assetRef: asset.ref,
    category: asset.category,
    makeModel: asset.makeModel,
    certificate: describeCertificate(certificate, asset, context),
    daysLeft: daysBetween(context.today, certificate.validTo),
  };
}

export function describeDetail(
  asset: StoredAsset,
  certificates: readonly StoredCertificate[],
  moves: readonly StoredMove[],
  context: DescribeContext,
): PlantAssetDetail {
  const location = (id: string | null) =>
    id === null ? null : (context.locations.get(id) ?? null);
  return {
    ...describeAsset(asset, certificates, context),
    certificates: certificates.map((one) => describeCertificate(one, asset, context)),
    moves: moves.flatMap((move) => {
      const to = location(move.toNodeId);
      return to === null
        ? []
        : [{ movedAt: move.movedAt.toISOString(), from: location(move.fromNodeId), to }];
    }),
  };
}
