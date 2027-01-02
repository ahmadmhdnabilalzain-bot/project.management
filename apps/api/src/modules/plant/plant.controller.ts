import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  createPlantAssetRoute,
  createPlantAssetSchema,
  createPlantCertificateRoute,
  createPlantCertificateSchema,
  type CreatePlantAsset,
  type CreatePlantCertificate,
  demobilisePlantAssetRoute,
  getPlantAssetRoute,
  getPlantCertificateBoardRoute,
  listPlantAssetsRoute,
  movePlantAssetRoute,
  movePlantAssetSchema,
  type MovePlantAsset,
  type PlantAssetDetail,
  type PlantAssetList,
  type PlantCertificateBoard,
  rejectPlantCertificateRoute,
  rejectPlantCertificateSchema,
  type RejectPlantCertificate,
  updatePlantAssetRoute,
  updatePlantAssetSchema,
  type UpdatePlantAsset,
  verifyPlantCertificateRoute,
  verifyPlantCertificateSchema,
  type VerifyPlantCertificate,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthorisedInService } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { PlantAssetService } from './plant-asset.service.js';
import { PlantCertificateService } from './plant-certificate.service.js';
import type { PlantCaller } from './plant.access.js';
import { PlantCommands } from './plant.commands.js';
import { idPipe, plantRequest, send } from './plant.request.js';

const etag = (reply: FastifyReply, asset: PlantAssetDetail): PlantAssetDetail => {
  reply.header('etag', formatRowVersionEtag(asset.rowVersion));
  return asset;
};

/** Who may write depends on which company the machine is recorded for, so the services decide. */
@Controller()
export class PlantController {
  constructor(
    @Inject(PlantAssetService) private readonly assets: PlantAssetService,
    @Inject(PlantCertificateService) private readonly certificates: PlantCertificateService,
    @Inject(PlantCommands) private readonly commands: PlantCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listPlantAssetsRoute)
  @AuthorisedInService()
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<PlantAssetList> {
    return this.within(request, projectId, (tx, caller) => this.assets.list(tx, caller));
  }

  @Route(getPlantCertificateBoardRoute)
  @AuthorisedInService()
  board(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<PlantCertificateBoard> {
    return this.within(request, projectId, (tx, caller) => this.certificates.board(tx, caller));
  }

  @Route(getPlantAssetRoute)
  @AuthorisedInService()
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('assetId', idPipe) assetId: string,
  ): Promise<PlantAssetDetail> {
    const asset = await this.within(request, projectId, (tx, caller) =>
      this.assets.get(tx, caller, assetId),
    );
    return etag(reply, asset);
  }

  @Route(createPlantAssetRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createPlantAssetSchema)) body: CreatePlantAsset,
  ): Promise<unknown> {
    const command = { ...plantRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.register(command, body));
  }

  @Route(updatePlantAssetRoute)
  @AuthorisedInService()
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('assetId', idPipe) assetId: string,
    @Body(new ZodValidationPipe(updatePlantAssetSchema)) body: UpdatePlantAsset,
  ): Promise<PlantAssetDetail> {
    const expected = parseIfMatch(request.headers['if-match']);
    const asset = await this.within(request, projectId, (tx, caller) =>
      this.assets.update(tx, caller, assetId, body, expected),
    );
    return etag(reply, asset);
  }

  @Route(movePlantAssetRoute)
  @HttpCode(200)
  @AuthorisedInService()
  async move(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('assetId', idPipe) assetId: string,
    @Body(new ZodValidationPipe(movePlantAssetSchema)) body: MovePlantAsset,
  ): Promise<PlantAssetDetail> {
    const expected = parseIfMatch(request.headers['if-match']);
    const asset = await this.within(request, projectId, (tx, caller) =>
      this.assets.move(tx, caller, assetId, body, expected),
    );
    return etag(reply, asset);
  }

  @Route(demobilisePlantAssetRoute)
  @HttpCode(200)
  @AuthorisedInService()
  async demobilise(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('assetId', idPipe) assetId: string,
  ): Promise<PlantAssetDetail> {
    const expected = parseIfMatch(request.headers['if-match']);
    const asset = await this.within(request, projectId, (tx, caller) =>
      this.assets.demobilise(tx, caller, assetId, expected),
    );
    return etag(reply, asset);
  }

  @Route(createPlantCertificateRoute)
  @AuthorisedInService()
  async recordCertificate(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('assetId', idPipe) assetId: string,
    @Body(new ZodValidationPipe(createPlantCertificateSchema)) body: CreatePlantCertificate,
  ): Promise<unknown> {
    const command = { ...plantRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.recordCertificate(command, assetId, body));
  }

  @Route(verifyPlantCertificateRoute)
  @HttpCode(200)
  @AuthorisedInService()
  verify(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('certificateId', idPipe) certificateId: string,
    @Body(new ZodValidationPipe(verifyPlantCertificateSchema)) body: VerifyPlantCertificate,
  ): Promise<PlantAssetDetail> {
    const expected = parseIfMatch(request.headers['if-match']);
    const decision = { outcome: 'verified', attachmentIds: body.attachmentIds } as const;
    return this.within(request, projectId, (tx, caller) =>
      this.certificates.decide(tx, caller, certificateId, decision, expected),
    );
  }

  @Route(rejectPlantCertificateRoute)
  @HttpCode(200)
  @AuthorisedInService()
  reject(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('certificateId', idPipe) certificateId: string,
    @Body(new ZodValidationPipe(rejectPlantCertificateSchema)) body: RejectPlantCertificate,
  ): Promise<PlantAssetDetail> {
    const expected = parseIfMatch(request.headers['if-match']);
    return this.within(request, projectId, (tx, caller) =>
      this.certificates.decide(
        tx,
        caller,
        certificateId,
        { outcome: 'rejected', reason: body.reason },
        expected,
      ),
    );
  }

  private within<T>(
    request: FastifyRequest,
    projectId: string,
    work: (tx: TenantTransaction, caller: PlantCaller) => Promise<T>,
  ): Promise<T> {
    const { caller, scope } = plantRequest(request, projectId);
    return this.database.withScope(scope, (tx) => work(tx, caller));
  }
}
