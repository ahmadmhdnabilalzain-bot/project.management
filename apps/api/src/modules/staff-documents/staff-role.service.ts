import { Inject, Injectable } from '@nestjs/common';
import { asc, sql } from 'drizzle-orm';
import { z } from 'zod';
import { Database } from '../../platform/database/database.js';
import type { Caller } from './caller.js';
import { cursorCode, cursorSortOrder, decodeCursor, pageOf } from './cursor.js';
import type {
  ListStaffRolesQuery,
  StaffRoleListResponse,
  StaffRoleResponse,
} from './staff-documents.contract.js';
import { staffRoles } from './staff-documents.schema.js';

const cursorKey = z.tuple([cursorSortOrder, cursorCode]);

/** The one role list of the tenant. Read only in this slice: the catalogue seeds it. */
@Injectable()
export class StaffRoleService {
  constructor(@Inject(Database) private readonly database: Database) {}

  async list(caller: Caller, query: ListStaffRolesQuery): Promise<StaffRoleListResponse> {
    const after = query.cursor === undefined ? undefined : decodeCursor(query.cursor, cursorKey);
    const rows = await this.database.withTenant(caller.tenantId, (tx) =>
      tx
        .select()
        .from(staffRoles)
        .where(
          after === undefined
            ? undefined
            : sql`(${staffRoles.sortOrder}, ${staffRoles.code}) > (${after[0]}, ${after[1]})`,
        )
        .orderBy(asc(staffRoles.sortOrder), asc(staffRoles.code))
        .limit(query.limit + 1),
    );
    const { data, page } = pageOf(rows, query.limit, (row) => [row.sortOrder, row.code]);
    const toResponse = (row: (typeof rows)[number]): StaffRoleResponse => ({
      id: row.id,
      code: row.code,
      nameEn: row.nameEn,
      nameAr: row.nameAr,
      origin: row.origin as StaffRoleResponse['origin'],
      departmentCode: row.departmentCode,
      tier: row.tier as StaffRoleResponse['tier'],
      partyTypes: row.partyTypes,
      sortOrder: row.sortOrder,
    });
    return { data: data.map(toResponse), page };
  }
}
