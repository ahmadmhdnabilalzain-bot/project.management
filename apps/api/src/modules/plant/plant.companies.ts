/**
 * The companies of a project as the register needs them. A company records its own machines; a
 * main contractor also records those of a company without a login (L-061). Nobody records for
 * another company that signs in. What was recorded stays with the company that recorded it.
 */
import type { PlantCompany } from '@pm/contracts';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { organisations, participants } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

export interface Appointment {
  readonly organisationId: string;
  readonly partyType: string;
  readonly signsIn: boolean;
}

const RECORD_ONLY_CONTRACTORS = ['nominated_subcontractor', 'domestic_subcontractor', 'supplier'];

export class PlantCompanies {
  constructor(
    private readonly appointments: readonly Appointment[],
    private readonly names: ReadonlyMap<string, PlantCompany>,
  ) {}

  /** Every company with an appointment that was not removed. */
  static async of(tx: TenantTransaction, projectId: string): Promise<PlantCompanies> {
    const rows = await tx
      .select({
        organisationId: participants.organisationId,
        partyType: participants.partyType,
        accessMode: participants.accessMode,
        name: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
      })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          isNull(participants.deletedAt),
          ne(participants.status, 'removed'),
        ),
      )
      .orderBy(organisations.legalNameEn, participants.organisationId);
    const names = new Map(
      rows.map(({ organisationId, name, nameAr }) => [
        organisationId,
        { organisationId, name, nameAr },
      ]),
    );
    const appointments = rows.map((row) => ({
      organisationId: row.organisationId,
      partyType: row.partyType,
      signsIn: row.accessMode === 'user',
    }));
    return new PlantCompanies(appointments, names);
  }

  /** A company no longer on the project keeps its id; its name is then blank. */
  named(organisationId: string): PlantCompany {
    return this.names.get(organisationId) ?? { organisationId, name: '', nameAr: null };
  }

  onProject(organisationId: string): boolean {
    return this.names.has(organisationId);
  }

  /**
   * Whether `actor` may change a machine on the register: only the company that registered it, and
   * only while it is on the project. Two main contractors may each record for the same
   * subcontractor; neither touches the other's entry.
   */
  keeps(actor: string, asset: { readonly recordedOrgId: string }): boolean {
    return asset.recordedOrgId === actor && this.onProject(actor);
  }

  /** Whether `actor` may record a machine that `userOrgId` works with. */
  mayActFor(actor: string, userOrgId: string): boolean {
    if (actor === userOrgId) return this.onProject(userOrgId);
    const of = (organisationId: string) =>
      this.appointments.filter((one) => one.organisationId === organisationId);
    const theirs = of(userOrgId);
    const recordOnly =
      theirs.length > 0 &&
      theirs.every((one) => !one.signsIn && RECORD_ONLY_CONTRACTORS.includes(one.partyType));
    return recordOnly && of(actor).some((one) => one.partyType === 'main_contractor');
  }

  all(): PlantCompany[] {
    return [...this.names.values()];
  }
}
