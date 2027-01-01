import { randomUUID } from 'node:crypto';
import type { TreeKind } from '@pm/contracts';
import type {
  NewNode,
  NewNodeWithId,
  NodeNames,
  NodeRecord,
  NodeUpdate,
  TreeStore,
} from '../../src/modules/project-structure/tree.repository.js';
import { isSameOrDescendant } from '../../src/modules/project-structure/tree-rules.js';

/**
 * A faithful in-memory `TreeStore` for unit tests of `TreeService`: live nodes
 * only, paths unique per project, tenant-blind (RLS is covered by the
 * integration tests against real Postgres). The `tx` argument is ignored.
 */
export class InMemoryTreeStore implements TreeStore {
  readonly nodes = new Map<string, NodeRecord>();
  readonly projects = new Set<string>();
  lockCalls = 0;

  constructor(private readonly kind: TreeKind) {}

  addProject(projectId: string): void {
    this.projects.add(projectId);
  }

  projectExists(_tx: unknown, projectId: string): Promise<boolean> {
    return Promise.resolve(this.projects.has(projectId));
  }

  lockProjectTree(): Promise<void> {
    this.lockCalls += 1;
    return Promise.resolve();
  }

  findById(_tx: unknown, id: string): Promise<NodeRecord | null> {
    return Promise.resolve(this.nodes.get(id) ?? null);
  }

  findByPath(_tx: unknown, projectId: string, path: string): Promise<NodeRecord | null> {
    return Promise.resolve(
      this.all().find((node) => node.projectId === projectId && node.path === path) ?? null,
    );
  }

  findRoots(_tx: unknown, projectId: string): Promise<NodeRecord[]> {
    return Promise.resolve(
      this.all().filter((node) => node.projectId === projectId && node.parentId === null),
    );
  }

  findChildren(_tx: unknown, parentId: string): Promise<NodeRecord[]> {
    return Promise.resolve(this.all().filter((node) => node.parentId === parentId));
  }

  findSubtree(_tx: unknown, projectId: string, path: string): Promise<NodeRecord[]> {
    return Promise.resolve(
      this.all()
        .filter((node) => node.projectId === projectId && isSameOrDescendant(node.path, path))
        .sort((a, b) => a.depth - b.depth),
    );
  }

  findByPaths(_tx: unknown, projectId: string, paths: string[]): Promise<NodeRecord[]> {
    return Promise.resolve(
      this.all()
        .filter((node) => node.projectId === projectId && paths.includes(node.path))
        .sort((a, b) => a.depth - b.depth),
    );
  }

  countChildren(_tx: unknown, parentId: string): Promise<number> {
    return Promise.resolve(this.all().filter((node) => node.parentId === parentId).length);
  }

  deepestDepthInSubtree(_tx: unknown, node: NodeRecord): Promise<number> {
    const depths = this.all()
      .filter(
        (other) => other.projectId === node.projectId && isSameOrDescendant(other.path, node.path),
      )
      .map((other) => other.depth);
    return Promise.resolve(Math.max(node.depth, ...depths));
  }

  findByProject(_tx: unknown, projectId: string): Promise<NodeRecord[]> {
    return Promise.resolve(this.all().filter((node) => node.projectId === projectId));
  }

  async insertMany(_tx: unknown, nodes: readonly NewNodeWithId[]): Promise<void> {
    for (const node of nodes) await this.insert(_tx, node, node.id);
  }

  renameMany(_tx: unknown, renames: readonly NodeNames[]): Promise<number> {
    let changed = 0;
    for (const { id, nameEn, nameAr, expectedRowVersion } of renames) {
      const current = this.nodes.get(id);
      if (current?.rowVersion !== expectedRowVersion) continue;
      this.nodes.set(id, { ...current, nameEn, nameAr, rowVersion: current.rowVersion + 1 });
      changed += 1;
    }
    return Promise.resolve(changed);
  }

  insert(_tx: unknown, node: NewNode, id: string = randomUUID()): Promise<NodeRecord> {
    const now = new Date().toISOString();
    const record: NodeRecord = {
      id,
      projectId: node.projectId,
      parentId: node.parentId,
      kind: this.kind,
      nodeType: node.nodeType,
      code: node.code,
      nameEn: node.nameEn,
      nameAr: node.nameAr,
      sortOrder: node.sortOrder,
      path: node.path,
      depth: node.depth,
      costCodeId: node.costCodeId,
      createdAt: now,
      updatedAt: now,
      rowVersion: 1,
    };
    this.nodes.set(record.id, record);
    return Promise.resolve(record);
  }

  shiftDescendants(
    _tx: unknown,
    shift: { projectId: string; fromPath: string; toPath: string; depthDelta: number },
  ): Promise<number> {
    const below = this.all().filter(
      (node) =>
        node.projectId === shift.projectId &&
        node.path !== shift.fromPath &&
        isSameOrDescendant(node.path, shift.fromPath),
    );
    below.forEach((node) => {
      this.nodes.set(node.id, {
        ...node,
        path: `${shift.toPath}${node.path.slice(shift.fromPath.length)}`,
        depth: node.depth + shift.depthDelta,
        rowVersion: node.rowVersion + 1,
      });
    });
    return Promise.resolve(below.length);
  }

  update(_tx: unknown, update: NodeUpdate): Promise<NodeRecord | null> {
    const current = this.nodes.get(update.id);
    if (current === undefined) {
      return Promise.reject(new Error('no such node'));
    }
    if (
      update.expectedRowVersion !== undefined &&
      update.expectedRowVersion !== current.rowVersion
    ) {
      return Promise.resolve(null);
    }
    const next: NodeRecord = {
      ...current,
      parentId: update.parentId,
      code: update.code,
      nameEn: update.nameEn,
      nameAr: update.nameAr,
      sortOrder: update.sortOrder,
      path: update.path,
      depth: update.depth,
      rowVersion: current.rowVersion + 1,
    };
    this.nodes.set(next.id, next);
    return Promise.resolve(next);
  }

  archive(_tx: unknown, id: string): Promise<void> {
    this.nodes.delete(id);
    return Promise.resolve();
  }

  private all(): NodeRecord[] {
    return [...this.nodes.values()];
  }
}
