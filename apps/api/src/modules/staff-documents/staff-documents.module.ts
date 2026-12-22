import { Module } from '@nestjs/common';

/**
 * Staff and company documents (design `docs/design/staff-and-company-documents.md`). Slice M11-1a
 * holds the reference data only: tables, seed catalogue and `seedStaffDocumentCatalogue`. No
 * routes, services or person records yet. Registered in `modules/registry.ts`.
 */
@Module({})
export class StaffDocumentsModule {}
