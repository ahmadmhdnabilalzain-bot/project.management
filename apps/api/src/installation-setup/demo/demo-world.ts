/**
 * The world the module seeds need: the demo companies on the demo project and its work packages.
 * Nobody here has a login or a password. Every step looks for what an
 * earlier run made, so a run that stopped is finished by running it again.
 */
import { randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DEMO_PACKAGES } from '../../modules/progress/demo-seed.js';
import { ProjectStructureService } from '../../modules/project-structure/project-structure.service.js';
import { ParticipantService } from '../../modules/tenancy/services/participant.service.js';
import { OrganisationService } from '../../modules/tenancy/services/organisation.service.js';
import { ProjectSetupService } from '../../modules/tenancy/services/project-setup.service.js';
import { Database } from '../../platform/database/database.js';
import { projects } from '../../platform/database/schema/index.js';
import { ProjectStages } from '../../platform/project-stages/project-stages.js';
import { DEMO_COMPANIES, DEMO_HOST_REF, type DemoCompany } from './demo-companies.js';

export const DEMO_PROJECT_CODE = 'LH';
const DEMO_PROJECT_NAME = 'Larkspur Heights Tower';

export interface DemoWorld {
  readonly tenantId: string;
  readonly projectId: string;
  readonly hostOrgId: string;
  /** The first administrator, whom the audit trail names for the demo records. */
  readonly actorId: string;
  /** Demo company reference to organisation id, the host's included. */
  readonly organisationIds: ReadonlyMap<string, string>;
  /** Demo work package reference to its work breakdown node. */
  readonly packageIds: ReadonlyMap<string, string>;
}

export interface Installation {
  readonly tenantId: string;
  readonly hostOrgId: string;
  readonly adminUserId: string;
}

export async function makeDemoWorld(
  app: INestApplicationContext,
  installation: Installation,
): Promise<DemoWorld> {
  const { tenantId, adminUserId } = installation;
  const organisationIds = await companies(app, installation);
  const projectId = await project(app, installation);
  await appointments(app, installation, projectId, organisationIds);
  await openSite(app, installation, projectId);
  const context = { tenantId, actorUserId: adminUserId };
  return {
    tenantId,
    projectId,
    hostOrgId: installation.hostOrgId,
    actorId: adminUserId,
    organisationIds,
    packageIds: await workPackages(app, context, projectId),
  };
}

async function companies(
  app: INestApplicationContext,
  { tenantId, hostOrgId, adminUserId }: Installation,
): Promise<Map<string, string>> {
  const service = app.get(OrganisationService, { strict: false });
  const context = { tenantId, actorUserId: adminUserId };
  const held = new Map((await service.list(context)).map((one) => [one.legalNameEn, one.id]));
  const ids = new Map([[DEMO_HOST_REF, hostOrgId]]);
  for (const company of DEMO_COMPANIES) {
    const id =
      held.get(company.name) ??
      (
        await service.create(context, {
          legalNameEn: company.name,
          partyTypes: [company.partyType],
        })
      ).id;
    ids.set(company.ref, id);
  }
  return ids;
}

async function project(
  app: INestApplicationContext,
  { tenantId, hostOrgId, adminUserId }: Installation,
): Promise<string> {
  const database = app.get(Database, { strict: false });
  const [existing] = await database.withTenant(tenantId, (tx) =>
    tx.select({ id: projects.id }).from(projects).where(eq(projects.code, DEMO_PROJECT_CODE)),
  );
  if (existing !== undefined) return existing.id;
  const projectId = randomUUID();
  const setup = app.get(ProjectSetupService, { strict: false });
  const actor = { tenantId, userId: adminUserId, orgId: hostOrgId, isHostAdmin: true };
  await database.withScope({ tenantId, projectId }, (tx) =>
    setup.createIn(tx, actor, projectId, { name: DEMO_PROJECT_NAME, code: DEMO_PROJECT_CODE }),
  );
  return projectId;
}

/** Demo companies have no login to accept with, so their appointments are put into force here. */
async function appointments(
  app: INestApplicationContext,
  { tenantId, adminUserId }: Installation,
  projectId: string,
  organisationIds: ReadonlyMap<string, string>,
): Promise<void> {
  const service = app.get(ParticipantService, { strict: false });
  const database = app.get(Database, { strict: false });
  const context = { tenantId, actorUserId: adminUserId };
  const held = new Set(
    (await service.listByProject(context, projectId)).map((one) => one.organisationId),
  );
  for (const company of DEMO_COMPANIES) {
    const organisationId = required(organisationIds, company.ref);
    if (held.has(organisationId)) continue;
    await database.withScope({ tenantId, projectId }, async (tx) => {
      const invited = await service.inviteIn(
        tx,
        context,
        appointment(projectId, organisationId, company),
      );
      await service.transitionIn(tx, context, invited.id, 'accept');
    });
  }
}

const appointment = (projectId: string, organisationId: string, company: DemoCompany) => ({
  projectId,
  organisationId,
  partyType: company.partyType,
  accessMode: company.accessMode,
  specialism: company.specialism,
  shortCode: company.shortCode,
});

/** Site records are refused before construction. */
async function openSite(
  app: INestApplicationContext,
  { tenantId, adminUserId }: Installation,
  projectId: string,
): Promise<void> {
  const stages = app.get(ProjectStages, { strict: false });
  await app.get(Database, { strict: false }).withScope({ tenantId, projectId }, async (tx) => {
    if (!(await stages.canOpen(tx, { tenantId, projectId }))) return;
    await stages.open(tx, {
      tenantId,
      projectId,
      to: 'construction',
      reason: 'Joined the platform while the works were under construction.',
      evidence: { kind: 'project', id: projectId },
      actorId: adminUserId,
    });
  });
}

async function workPackages(
  app: INestApplicationContext,
  context: { tenantId: string; actorUserId: string },
  projectId: string,
): Promise<Map<string, string>> {
  const { wbs } = app.get(ProjectStructureService, { strict: false });
  const [root] = await wbs.listRoots(context, projectId);
  const rootNodeId =
    root?.id ??
    (
      await wbs.createNode(context, projectId, {
        parentId: null,
        nodeType: 'project',
        code: 'ROOT',
        nameEn: DEMO_PROJECT_NAME,
      })
    ).id;
  const held = new Map(
    (await wbs.listChildren(context, rootNodeId)).map((node) => [node.code, node.id]),
  );
  const packageIds = new Map<string, string>();
  for (const [sortOrder, item] of DEMO_PACKAGES.entries()) {
    const code = item.key.toUpperCase();
    const id =
      held.get(code) ??
      (
        await wbs.createNode(context, projectId, {
          parentId: rootNodeId,
          nodeType: 'package',
          code,
          nameEn: item.key,
          sortOrder,
        })
      ).id;
    packageIds.set(item.key, id);
  }
  return packageIds;
}

export function required(map: ReadonlyMap<string, string>, key: string): string {
  const value = map.get(key);
  if (value === undefined) throw new Error(`Demo seed: nothing is known as "${key}".`);
  return value;
}
