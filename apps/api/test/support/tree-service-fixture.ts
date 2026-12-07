import { randomUUID } from 'node:crypto';
import type { CreateNodeInput, StructureNode, TreeKind } from '@pm/contracts';
import { vi, type Mock } from 'vitest';
import type { ActorContext } from '../../src/modules/project-structure/project-structure.types.js';
import { TreeService } from '../../src/modules/project-structure/tree.service.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { createStub } from './create-stub.js';
import { InMemoryTreeStore } from './in-memory-tree-store.js';

export const ctx: ActorContext = { tenantId: randomUUID(), actorUserId: randomUUID() };
export const PROJECT = randomUUID();
export const OTHER_PROJECT = randomUUID();

/** A `TreeService` over an in-memory store and a pass-through tenant transaction. */
export interface TreeFixture {
  readonly service: TreeService;
  readonly store: InMemoryTreeStore;
  readonly create: (
    parentId: string | null,
    nodeType: string,
    code: string,
    project?: string,
    extra?: Partial<CreateNodeInput>,
  ) => Promise<StructureNode>;
  readonly logger: { readonly info: Mock };
}

export function setupTree(kind: TreeKind): TreeFixture {
  const store = new InMemoryTreeStore(kind);
  store.addProject(PROJECT);
  store.addProject(OTHER_PROJECT);
  const database = {
    withTenant: <T>(_tenantId: string, fn: (tx: TenantTransaction) => Promise<T>): Promise<T> =>
      fn(createStub<TenantTransaction>({})),
  };
  const logger = { info: vi.fn() };
  const service = new TreeService(kind, database, store, logger);
  const create = (
    parentId: string | null,
    nodeType: string,
    code: string,
    project: string = PROJECT,
    extra: Partial<CreateNodeInput> = {},
  ): Promise<StructureNode> =>
    service.createNode(ctx, project, {
      parentId,
      nodeType,
      code,
      nameEn: `Name ${code}`,
      ...extra,
    });
  return { service, store, create, logger };
}

export const pathsOf = (nodes: StructureNode[]): string[] => nodes.map((node) => node.path);

/** The version precondition a client would send after reading `node` (project from the URL, `rowVersion` from the ETag). */
export const versionOf = (node: StructureNode) => ({
  projectId: node.projectId,
  expectedRowVersion: node.rowVersion,
});
