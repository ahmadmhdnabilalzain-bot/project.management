/** The companies of a project, as handover needs them: who provides, who is named, who reviews. */
import type { HandoverCompany } from '@pm/contracts';
import { and, eq, isNull } from 'drizzle-orm';
import { organisations, participants } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

interface Appointment {
  readonly participantId: string;
  readonly organisationId: string;
  readonly partyType: string;
  readonly partyClass: string;
  readonly signsIn: boolean;
  readonly active: boolean;
  readonly removed: boolean;
}

const OVERSIGHT = ['developer', 'consultant'];
const REVIEWER_ORDER = ['lead_consultant', 'supervision_consultant'];
/** Who may take over a review nobody chose them for: design or supervision of any discipline. */
const STAND_IN_ANY = ['lead_consultant', 'supervision_consultant'];
const STAND_IN_MEP = 'mep_consultant';
const MEP_DISCIPLINES = ['MEP', 'MEC', 'ELE', 'PHE', 'FF'];
const CONTRACTOR_SIDE = ['contractor', 'subcontractor', 'supplier'];
const RECORD_ONLY_NAMED = ['subcontractor', 'supplier'];
const EMPLOYER_SIDE = ['developer', 'pmc'];

export class ProjectCompanies {
  private constructor(
    private readonly appointments: readonly Appointment[],
    private readonly names: ReadonlyMap<string, HandoverCompany>,
  ) {}

  /** Read in appointment order, so "the longest appointed" is the first that matches. */
  static async of(tx: TenantTransaction, projectId: string): Promise<ProjectCompanies> {
    const rows = await tx
      .select({
        participantId: participants.id,
        organisationId: participants.organisationId,
        partyType: participants.partyType,
        partyClass: participants.partyClass,
        accessMode: participants.accessMode,
        status: participants.status,
        name: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
      })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(and(eq(participants.projectId, projectId), isNull(participants.deletedAt)))
      .orderBy(participants.createdAt, participants.id);
    const appointments = rows.map((row) => ({
      participantId: row.participantId,
      organisationId: row.organisationId,
      partyType: row.partyType,
      partyClass: row.partyClass,
      signsIn: row.accessMode === 'user',
      active: row.status === 'active',
      removed: row.status === 'removed',
    }));
    const names = new Map(
      rows.map(({ organisationId, name, nameAr }) => [
        organisationId,
        { organisationId, name, nameAr },
      ]),
    );
    return new ProjectCompanies(appointments, names);
  }

  /** A company no longer on the project keeps its id; its name is then blank. */
  named(organisationId: string): HandoverCompany {
    return this.names.get(organisationId) ?? { organisationId, name: '', nameAr: null };
  }

  isContractorSide(organisationId: string): boolean {
    return this.any(organisationId, (a) => CONTRACTOR_SIDE.includes(a.partyClass));
  }

  /**
   * The client's side or a consultant, and nothing of the contractor's side: who reads what a
   * decider wrote, beside the provider (design §4.4).
   */
  isClientOrConsultant(organisationId: string): boolean {
    return (
      !this.isContractorSide(organisationId) &&
      this.any(organisationId, (a) => OVERSIGHT.includes(a.partyClass))
    );
  }

  /** No appointment on the project stands any more. A suspended company has not left. */
  hasLeft(organisationId: string): boolean {
    return !this.any(organisationId, (a) => !a.removed);
  }

  /** A contractor that signs in: the only kind of company that submits an item. */
  mayProvide(organisationId: string): boolean {
    return this.any(organisationId, (a) => a.active && a.signsIn && a.partyClass === 'contractor');
  }

  /** A subcontractor or supplier on record (L-061). */
  mayBeNamed(organisationId: string): boolean {
    return this.any(
      organisationId,
      (a) => a.active && !a.signsIn && RECORD_ONLY_NAMED.includes(a.partyClass),
    );
  }

  /** A consultant that signs in. Nobody of the contractor's side reviews, whatever else it holds. */
  mayReview(organisationId: string): boolean {
    return (
      !this.isContractorSide(organisationId) &&
      this.any(organisationId, (a) => a.active && a.signsIn && a.partyClass === 'consultant')
    );
  }

  /** A company that signs in and is not of the contractor's side: the only kind that waives. */
  mayApproveWaivers(organisationId: string): boolean {
    return (
      !this.isContractorSide(organisationId) &&
      this.any(organisationId, (a) => a.active && a.signsIn)
    );
  }

  /** Only the main contractor hands the package over. */
  mayIssue(organisationId: string): boolean {
    return this.any(
      organisationId,
      (a) => a.active && a.signsIn && a.partyType === 'main_contractor',
    );
  }

  /**
   * Whether the package may go to these participants: each the employer or its project manager
   * and able to sign in, with the employer among them.
   */
  mayReceivePackage(participantIds: readonly string[]): boolean {
    const named = participantIds.map((id) =>
      this.appointments.find((a) => a.participantId === id && a.active && a.signsIn),
    );
    return (
      named.every((a) => a !== undefined && EMPLOYER_SIDE.includes(a.partyType)) &&
      named.some((a) => a?.partyType === 'developer')
    );
  }

  waiverApprovers(): string[] {
    const ids = new Set(this.appointments.map((a) => a.organisationId));
    return [...ids].filter((id) => this.mayApproveWaivers(id));
  }

  /** The longest appointed lead consultant that signs in, else supervision consultant. */
  defaultReviewer(): string | null {
    for (const partyType of REVIEWER_ORDER) {
      const found = this.appointments.find(
        // The appointment itself must stand: a removed lead does not outrank the one who replaced it.
        (a) => a.partyType === partyType && a.active && this.mayReview(a.organisationId),
      );
      if (found !== undefined) return found.organisationId;
    }
    return null;
  }

  /**
   * Who reviews a submission now: the company set on the item, or the default when none is. When
   * the one set can no longer review, the one other consultant appointed to design or supervise
   * the item's discipline if there is exactly one, else none: a person chooses.
   */
  reviewerFor(standing: string | null, disciplineCode: string | null): string | null {
    if (standing === null) return this.defaultReviewer();
    if (this.mayReview(standing)) return standing;
    const mep = disciplineCode !== null && MEP_DISCIPLINES.includes(disciplineCode);
    const others = new Set(
      this.appointments
        .filter((a) => a.active && this.mayReview(a.organisationId))
        .filter((a) => STAND_IN_ANY.includes(a.partyType) || (mep && a.partyType === STAND_IN_MEP))
        .map((a) => a.organisationId),
    );
    const [only] = others;
    return others.size === 1 ? (only ?? null) : null;
  }

  private any(organisationId: string, matches: (appointment: Appointment) => boolean): boolean {
    return this.appointments.some((a) => a.organisationId === organisationId && matches(a));
  }
}
