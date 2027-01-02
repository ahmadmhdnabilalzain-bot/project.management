import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';
import {
  plantAssetDetailSchema,
  plantAssetListSchema,
  plantCertificateBoardSchema,
} from './schemas.js';

const problem = (description: string) =>
  ({
    description,
    schema: problemDetailsSchema,
    contentType: PROBLEM_CONTENT_TYPE,
  }) satisfies ResponseContract;

const readProblems = {
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the record does not exist for the caller.'),
};

const writeProblems = {
  400: problem('Bad body, `If-Match` or `Idempotency-Key`.'),
  ...readProblems,
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the change; see `code`.'),
};

const tags = ['plant'];
const ASSETS = '/v1/projects/{projectId}/plant-assets';
const ASSET = `${ASSETS}/{assetId}`;
const CERTIFICATE = '/v1/projects/{projectId}/plant-certificates/{certificateId}';

const asset = { description: 'The machine.', schema: plantAssetDetailSchema };

export const listPlantAssetsRoute = defineRoute({
  operationId: 'listPlantAssets',
  method: 'get',
  path: ASSETS,
  summary: 'The plant register: every machine, its certification and where it stands',
  tags,
  responses: {
    200: { description: 'The machines.', schema: plantAssetListSchema },
    ...readProblems,
  },
});

export const getPlantAssetRoute = defineRoute({
  operationId: 'getPlantAsset',
  method: 'get',
  path: ASSET,
  summary: 'One machine with its certificates and moves',
  tags,
  responses: { 200: asset, ...readProblems },
});

export const createPlantAssetRoute = defineRoute({
  operationId: 'createPlantAsset',
  method: 'post',
  path: ASSETS,
  summary: 'Register a machine (`Idempotency-Key`)',
  tags,
  responses: { 201: asset, ...writeProblems },
});

export const updatePlantAssetRoute = defineRoute({
  operationId: 'updatePlantAsset',
  method: 'patch',
  path: ASSET,
  summary: 'Change what is recorded about a machine (`If-Match`)',
  tags,
  responses: { 200: asset, ...writeProblems },
});

export const movePlantAssetRoute = defineRoute({
  operationId: 'movePlantAsset',
  method: 'post',
  path: `${ASSET}/moves`,
  summary: 'Put a machine at a location (`If-Match`)',
  tags,
  responses: { 200: asset, ...writeProblems },
});

export const demobilisePlantAssetRoute = defineRoute({
  operationId: 'demobilisePlantAsset',
  method: 'post',
  path: `${ASSET}/demobilisation`,
  summary: 'Record that a machine has left the site (`If-Match`)',
  tags,
  responses: { 200: asset, ...writeProblems },
});

export const getPlantCertificateBoardRoute = defineRoute({
  operationId: 'getPlantCertificateBoard',
  method: 'get',
  path: '/v1/projects/{projectId}/plant-certificates/board',
  summary: 'Certificates of the machines on the project, in force or waiting to be confirmed',
  tags,
  responses: {
    200: { description: 'The certificates.', schema: plantCertificateBoardSchema },
    ...readProblems,
  },
});

export const createPlantCertificateRoute = defineRoute({
  operationId: 'createPlantCertificate',
  method: 'post',
  path: `${ASSET}/certificates`,
  summary: 'Record a certificate of a machine (`Idempotency-Key`)',
  tags,
  responses: { 201: asset, ...writeProblems },
});

export const verifyPlantCertificateRoute = defineRoute({
  operationId: 'verifyPlantCertificate',
  method: 'post',
  path: `${CERTIFICATE}/verification`,
  summary: 'Confirm a certificate that another person recorded (`If-Match`)',
  tags,
  responses: { 200: asset, ...writeProblems },
});

export const rejectPlantCertificateRoute = defineRoute({
  operationId: 'rejectPlantCertificate',
  method: 'post',
  path: `${CERTIFICATE}/rejection`,
  summary: 'Refuse a certificate, with the reason (`If-Match`)',
  tags,
  responses: { 200: asset, ...writeProblems },
});

export const PLANT_ROUTES = [
  listPlantAssetsRoute,
  getPlantAssetRoute,
  createPlantAssetRoute,
  updatePlantAssetRoute,
  movePlantAssetRoute,
  demobilisePlantAssetRoute,
  getPlantCertificateBoardRoute,
  createPlantCertificateRoute,
  verifyPlantCertificateRoute,
  rejectPlantCertificateRoute,
] as const;
