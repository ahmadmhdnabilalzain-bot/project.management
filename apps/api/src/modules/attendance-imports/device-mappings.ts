import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import {
  attendanceColumnMappings,
  attendanceDevices,
  attendanceDeviceWorkerMap,
  projectPeople,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { StoredColumnMapping, WorkerMap } from './import.contract.js';
import { IMPORT_ERROR_REASONS, ImportError } from './import.errors.js';
import type { ImportCaller } from './import.scope.js';

const INSERT_CHUNK = 500;

/**
 * How a device's files are read: which columns, and which worker each person id of the terminal
 * stands for. Private to the company that owns the device.
 */
export class DeviceMappings {
  constructor(private readonly audit: Pick<AuditWriter, 'record'>) {}

  /** The device, when the caller's company owns it. Another's answers as a missing one. */
  async ownDevice(
    tx: TenantTransaction,
    caller: ImportCaller,
    projectId: string,
    deviceId: string,
  ): Promise<{ status: string }> {
    const [device] = await tx
      .select({ status: attendanceDevices.status })
      .from(attendanceDevices)
      .where(
        and(
          eq(attendanceDevices.projectId, projectId),
          eq(attendanceDevices.id, deviceId),
          eq(attendanceDevices.ownerOrgId, caller.orgId),
        ),
      );
    if (device === undefined) throw new ImportError(IMPORT_ERROR_REASONS.notFound);
    return device;
  }

  async columnMapping(
    tx: TenantTransaction,
    caller: ImportCaller,
    projectId: string,
    deviceId: string,
  ): Promise<StoredColumnMapping> {
    await this.ownDevice(tx, caller, projectId, deviceId);
    const [latest] = await tx
      .select({ id: attendanceColumnMappings.id, mapping: attendanceColumnMappings.mapping })
      .from(attendanceColumnMappings)
      .where(
        and(
          eq(attendanceColumnMappings.projectId, projectId),
          eq(attendanceColumnMappings.deviceId, deviceId),
        ),
      )
      .orderBy(desc(attendanceColumnMappings.createdAt), desc(attendanceColumnMappings.id))
      .limit(1);
    if (latest === undefined) throw new ImportError(IMPORT_ERROR_REASONS.notFound);
    return latest;
  }

  async putColumnMapping(
    tx: TenantTransaction,
    caller: ImportCaller,
    projectId: string,
    deviceId: string,
    mapping: StoredColumnMapping['mapping'],
  ): Promise<StoredColumnMapping> {
    await this.ownDevice(tx, caller, projectId, deviceId);
    const id = randomUUID();
    await tx.insert(attendanceColumnMappings).values({
      id,
      tenantId: caller.tenantId,
      projectId,
      deviceId,
      ownerOrgId: caller.orgId,
      mapping,
      createdBy: caller.userId,
    });
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: 'attendance.column_mapping_set',
      recordType: 'attendance_device',
      recordId: deviceId,
      after: { columnMappingId: id, mapping },
    });
    return { id, mapping };
  }

  async workerMap(
    tx: TenantTransaction,
    caller: ImportCaller,
    projectId: string,
    deviceId: string,
  ): Promise<WorkerMap> {
    await this.ownDevice(tx, caller, projectId, deviceId);
    return { entries: await this.entries(tx, projectId, deviceId) };
  }

  async putWorkerMap(
    tx: TenantTransaction,
    caller: ImportCaller,
    projectId: string,
    deviceId: string,
    map: WorkerMap,
  ): Promise<WorkerMap> {
    await this.ownDevice(tx, caller, projectId, deviceId);
    const known = await this.ownRosterIds(tx, caller, projectId);
    if (map.entries.some((entry) => !known.has(entry.workerId))) {
      throw new ImportError(IMPORT_ERROR_REASONS.workerUnknown);
    }
    await tx
      .delete(attendanceDeviceWorkerMap)
      .where(
        and(
          eq(attendanceDeviceWorkerMap.projectId, projectId),
          eq(attendanceDeviceWorkerMap.deviceId, deviceId),
        ),
      );
    for (let at = 0; at < map.entries.length; at += INSERT_CHUNK) {
      await tx.insert(attendanceDeviceWorkerMap).values(
        map.entries.slice(at, at + INSERT_CHUNK).map((entry) => ({
          tenantId: caller.tenantId,
          projectId,
          deviceId,
          ownerOrgId: caller.orgId,
          externalPersonId: entry.externalPersonId,
          workerId: entry.workerId,
          mappedBy: caller.userId,
        })),
      );
    }
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: 'attendance.worker_map_set',
      recordType: 'attendance_device',
      recordId: deviceId,
      after: { entries: map.entries.length },
    });
    return { entries: await this.entries(tx, projectId, deviceId) };
  }

  entries(
    tx: TenantTransaction,
    projectId: string,
    deviceId: string,
  ): Promise<WorkerMap['entries']> {
    return tx
      .select({
        externalPersonId: attendanceDeviceWorkerMap.externalPersonId,
        workerId: attendanceDeviceWorkerMap.workerId,
      })
      .from(attendanceDeviceWorkerMap)
      .where(
        and(
          eq(attendanceDeviceWorkerMap.projectId, projectId),
          eq(attendanceDeviceWorkerMap.deviceId, deviceId),
        ),
      )
      .orderBy(attendanceDeviceWorkerMap.externalPersonId);
  }

  /** A gate owner maps only their own workers; another company's is as unknown as a missing one. */
  private async ownRosterIds(
    tx: TenantTransaction,
    caller: ImportCaller,
    projectId: string,
  ): Promise<Set<string>> {
    const people = await tx
      .select({ workerId: projectPeople.workerId })
      .from(projectPeople)
      .where(
        and(eq(projectPeople.projectId, projectId), eq(projectPeople.ownerOrgId, caller.orgId)),
      );
    return new Set(people.map((person) => person.workerId));
  }
}
