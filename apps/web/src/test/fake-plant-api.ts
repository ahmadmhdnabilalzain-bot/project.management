import {
  type AttachmentResponse,
  createPlantAssetRoute,
  createPlantCertificateRoute,
  demobilisePlantAssetRoute,
  getPlantAssetRoute,
  getPlantCertificateBoardRoute,
  listAttachmentsRoute,
  listPlantAssetsRoute,
  movePlantAssetRoute,
  rejectPlantCertificateRoute,
  updatePlantAssetRoute,
  verifyPlantCertificateRoute,
  type PlantAssetDetail,
  type PlantAssetList,
  type PlantBoardEntry,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';
import { id } from './fake-contracts';

export const COMPANY = { organisationId: id('b2'), name: 'Ironbark', nameAr: 'أيرنبارك' };
export const TOWER = { id: id('91'), code: 'P1', nameEn: 'Tower', nameAr: 'البرج' };

export const plantCertificate: PlantAssetDetail['certificates'][number] = {
  id: id('c1'),
  ref: 'PCERT-TWR-0001',
  certificateType: 'third_party_examination',
  issuingBody: 'Gulf Inspection Bureau',
  accreditationRef: null,
  certificateNo: 'GIB-77',
  serialNoOnCertificate: 'TC-1',
  validFrom: '2026-01-01',
  validTo: '2027-06-30',
  state: 'pending_verification',
  rejectionReason: null,
  rowVersion: 1,
  mayDecide: false,
  mayAttach: false,
};

export function plantAsset(changes: Partial<PlantAssetDetail> = {}): PlantAssetDetail {
  return {
    id: id('e1'),
    ref: 'EQP-TWR-0001',
    ownership: 'owned',
    category: 'tower_crane',
    makeModel: 'Liebherr 280',
    serialNo: 'TC-1',
    plateNo: null,
    yearOfManufacture: 2022,
    capacityValue: 12,
    capacityUnit: 't',
    owner: COMPANY,
    supplier: null,
    user: COMPANY,
    location: null,
    onSiteFrom: null,
    expectedReleaseOn: null,
    demobilisedOn: null,
    status: 'registered',
    certification: 'missing',
    certificateValidTo: null,
    rowVersion: 3,
    actions: [],
    certificates: [],
    moves: [],
    ...changes,
  };
}

export interface FakePlant {
  assets?: readonly PlantAssetDetail[];
  mayCreate?: boolean;
  board?: readonly PlantBoardEntry[];
  /** Makes every change fail; reading still works. */
  refuseChanges?: Error;
  failOnce?: Record<string, Error[]>;
  /** What is attached to every certificate. */
  files?: readonly Partial<AttachmentResponse>[];
}

const summary = ({ certificates: _c, moves: _m, ...asset }: PlantAssetDetail) => asset;

/** The plant routes at the client's edge, following the contracts of `@pm/contracts`. */
export function fakePlant(server: FakePlant = {}) {
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const { operationId } = route;
    const ok = (data: unknown, status = 200) => Promise.resolve({ status, data });
    const assets = server.assets ?? [];
    const record = assets.find((one) => one.id === options.params?.['assetId']);
    const failure = server.failOnce?.[operationId]?.shift();
    if (failure) return Promise.reject(failure);
    switch (operationId) {
      case listPlantAssetsRoute.operationId: {
        const mayCreate = server.mayCreate === true;
        const list: PlantAssetList = {
          items: assets.map(summary),
          truncated: false,
          mayCreate,
          choices: mayCreate
            ? { users: [COMPANY], owners: [COMPANY], locations: [TOWER] }
            : { users: [], owners: [], locations: [] },
        };
        return ok(list);
      }
      case getPlantCertificateBoardRoute.operationId:
        return ok({ items: server.board ?? [], truncated: false });
      case getPlantAssetRoute.operationId:
        return record ? ok(record) : Promise.reject(refusal(404, 'NOT_FOUND', operationId));
      case listAttachmentsRoute.operationId:
        return ok({ items: server.files ?? [] });
      case createPlantAssetRoute.operationId:
      case updatePlantAssetRoute.operationId:
      case movePlantAssetRoute.operationId:
      case demobilisePlantAssetRoute.operationId:
      case createPlantCertificateRoute.operationId:
      case verifyPlantCertificateRoute.operationId:
      case rejectPlantCertificateRoute.operationId:
        if (server.refuseChanges) return Promise.reject(server.refuseChanges);
        return ok(record ?? assets[0] ?? plantAsset(), 201);
      default:
        return Promise.reject(new Error(`Not faked: ${operationId}`));
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
